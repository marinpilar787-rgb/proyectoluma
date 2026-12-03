'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, CircleHelp, LogIn, LogOut, ScanFace, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react'
import type { AuthChangeEvent, Session } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'

type FaceApiModule = typeof import('@vladmandic/face-api')
type SavedFace = { id: string; name: string; descriptor: number[] }
type Status = 'idle' | 'loading' | 'camera' | 'error'
type FaceTemplateRow = { id: string; name: string; descriptor: number[] }
type AttendanceEvent = 'entrada' | 'salida'
type AttendanceLog = { id: string; person_name: string; event_type: AttendanceEvent; created_at: string }

const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model'
const MATCH_THRESHOLD = 0.52
const ATTENDANCE_COOLDOWN_MS = 15_000

export function FaceRecognitionStudio({ initialUserId }: { initialUserId: string | null }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const faceApiRef = useRef<FaceApiModule | null>(null)
  const modelsReadyRef = useRef(false)
  const attendanceScanBusyRef = useRef(false)
  const attendanceCooldownsRef = useRef(new Map<string, number>())
  const [status, setStatus] = useState<Status>('idle')
  const [faces, setFaces] = useState<SavedFace[]>([])
  const [attendanceMode, setAttendanceMode] = useState<AttendanceEvent>('entrada')
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>([])
  const [attendanceLoading, setAttendanceLoading] = useState(false)
  const [name, setName] = useState('')
  const [message, setMessage] = useState('Activa la cámara para comenzar.')
  const [result, setResult] = useState<{ kind: 'success' | 'error' | 'warning'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [userId, setUserId] = useState<string | null>(initialUserId)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authBusy, setAuthBusy] = useState(false)

  const supabase = createClient()

  const loadFaces = useCallback(async () => {
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) {
      setUserId(null)
      setFaces([])
      return
    }
    setUserId(user.id)
    const { data, error } = await supabase
      .from('face_templates')
      .select('id,name,descriptor')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) {
      setResult({ kind: 'error', text: 'No se pudieron consultar las plantillas faciales.' })
      return
    }

    const rows = (data ?? []) as FaceTemplateRow[]
    setFaces(rows
      .filter((row) => Array.isArray(row.descriptor) && row.descriptor.length === 128)
      .map((row) => ({ id: row.id, name: row.name, descriptor: row.descriptor })))
  }, [supabase])

  const loadAttendance = useCallback(async (forUserId: string) => {
    const now = new Date()
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
    const startOfTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString()
    setAttendanceLoading(true)
    const { data, error } = await supabase
      .from('attendance_logs')
      .select('id,person_name,event_type,created_at')
      .eq('user_id', forUserId)
      .gte('created_at', startOfDay)
      .lt('created_at', startOfTomorrow)
      .order('created_at', { ascending: false })
      .limit(50)

    setAttendanceLoading(false)
    if (error) {
      setResult({ kind: 'error', text: 'No se pudo cargar el historial de asistencia de hoy.' })
      return
    }

    setAttendanceLogs((data ?? []) as AttendanceLog[])
  }, [supabase])

  useEffect(() => {
    if (initialUserId) {
      void loadFaces()
      void loadAttendance(initialUserId)
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      setUserId(session?.user.id ?? null)
      if (session?.user) {
        void loadFaces()
        void loadAttendance(session.user.id)
      } else {
        setFaces([])
        setAttendanceLogs([])
      }
    })

    return () => subscription.unsubscribe()
  }, [initialUserId, loadAttendance, loadFaces, supabase])

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setStatus('idle')
    setMessage('Cámara apagada.')
  }, [])

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  const startCamera = useCallback(async () => {
    setResult(null)
    setStatus('loading')
    setMessage('Preparando reconocimiento facial…')
    try {
      const faceapi = faceApiRef.current ?? await import('@vladmandic/face-api')
      faceApiRef.current = faceapi
      if (!modelsReadyRef.current) {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
          faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
          faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
        ])
        modelsReadyRef.current = true
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user' } })
      streamRef.current = stream
      if (!videoRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        streamRef.current = null
        return
      }
      videoRef.current.srcObject = stream
      await videoRef.current.play()
      setStatus('camera')
      setMessage('Cámara lista. Se marcará automáticamente el modo de asistencia seleccionado.')
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      setStatus('error')
      const errorName = error instanceof DOMException ? error.name : ''
      const errorMessages: Record<string, string> = {
        NotAllowedError: 'Permite el acceso a la cámara en tu navegador e inténtalo de nuevo.',
        NotFoundError: 'No encontramos una cámara conectada. Conecta una e inténtalo de nuevo.',
        NotReadableError: 'No se pudo usar la cámara. Puede estar ocupada por otra aplicación.',
      }
      setMessage(errorMessages[errorName] ?? 'No se pudo iniciar la cámara o cargar el modelo. Revisa la conexión y los permisos.')
    }
  }, [])

  const getDescriptor = useCallback(async () => {
    const faceapi = faceApiRef.current
    const video = videoRef.current
    if (!faceapi || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      throw new Error('Espera a que la cámara esté lista.')
    }
    const detection = await faceapi.detectSingleFace(
      video,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }),
    ).withFaceLandmarks().withFaceDescriptor()
    return detection ? Array.from(detection.descriptor) : null
  }, [])

  const registerFace = useCallback(async () => {
    const cleanName = name.trim()
    if (!cleanName) {
      setResult({ kind: 'error', text: 'Escribe un nombre antes de registrar el rostro.' })
      return
    }
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) {
      setUserId(null)
      setResult({ kind: 'error', text: 'Inicia sesión para registrar una plantilla facial.' })
      return
    }
    setBusy(true)
    setResult(null)
    try {
      const descriptor = await getDescriptor()
      if (!descriptor) throw new Error('No se detectó un rostro. Mira a la cámara con buena iluminación.')
      const faceapi = faceApiRef.current
      const duplicate = faces.find((face) => faceapi && faceapi.euclideanDistance(
        new Float32Array(descriptor), new Float32Array(face.descriptor),
      ) < MATCH_THRESHOLD)
      if (duplicate) {
        setResult({ kind: 'error', text: `Este rostro ya está registrado como ${duplicate.name}.` })
        return
      }
      const { data, error } = await supabase
        .from('face_templates')
        .insert({ user_id: user.id, name: cleanName, descriptor })
        .select('id,name,descriptor')
        .single()
      if (error || !data) throw new Error(error?.message ?? 'No se pudo guardar la plantilla facial.')

      setFaces((current) => [{ id: data.id, name: data.name, descriptor: data.descriptor }, ...current])
      setName('')
      setResult({ kind: 'success', text: `${cleanName} quedó guardado en Supabase.` })
    } catch (error) {
      setResult({ kind: 'error', text: error instanceof Error ? error.message : 'No se pudo registrar el rostro.' })
    } finally {
      setBusy(false)
    }
  }, [faces, getDescriptor, name, supabase])

  const recordAttendance = useCallback(async (face: SavedFace, eventType: AttendanceEvent) => {
    if (!userId) throw new Error('Inicia sesión para registrar asistencia.')
    const cooldownKey = `${face.id}:${eventType}`
    if ((attendanceCooldownsRef.current.get(cooldownKey) ?? 0) > Date.now()) return

    const { data, error } = await supabase.rpc('record_attendance', {
      p_user_id: userId,
      p_face_template_id: face.id,
      p_event_type: eventType,
    })
    if (error) throw error
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('La base de datos no devolvió el resultado del registro de asistencia.')
    }

    const outcome = data[0] as { recorded?: unknown; logged_at?: unknown }
    if (typeof outcome.recorded !== 'boolean' || typeof outcome.logged_at !== 'string') {
      throw new Error('La respuesta del registro de asistencia no tiene el formato esperado.')
    }

    const loggedAt = new Date(outcome.logged_at)
    attendanceCooldownsRef.current.set(cooldownKey, loggedAt.getTime() + ATTENDANCE_COOLDOWN_MS)
    if (outcome.recorded) {
      setResult({
        kind: 'success',
        text: `${eventType === 'entrada' ? 'Entrada' : 'Salida'} marcada para ${face.name} a las ${loggedAt.toLocaleTimeString('es-MX')}.`,
      })
      void loadAttendance(userId)
    } else {
      setResult({
        kind: 'warning',
        text: `La ${eventType} de ${face.name} ya se marcó hace menos de 15 segundos.`,
      })
    }
  }, [loadAttendance, supabase, userId])

  useEffect(() => {
    if (status !== 'camera' || !userId || faces.length === 0) return

    const intervalId = window.setInterval(async () => {
      if (attendanceScanBusyRef.current) return
      attendanceScanBusyRef.current = true
      let matchedFace: SavedFace | undefined
      try {
        const descriptor = await getDescriptor()
        if (!descriptor) return
        const faceapi = faceApiRef.current
        if (!faceapi) return
        matchedFace = faces
          .map((face) => ({
            face,
            distance: faceapi.euclideanDistance(new Float32Array(descriptor), new Float32Array(face.descriptor)),
          }))
          .sort((a, b) => a.distance - b.distance)
          .find((candidate) => candidate.distance <= MATCH_THRESHOLD)?.face
        if (matchedFace) await recordAttendance(matchedFace, attendanceMode)
      } catch (error) {
        if (matchedFace) {
          attendanceCooldownsRef.current.set(
            `${matchedFace.id}:${attendanceMode}`,
            Date.now() + ATTENDANCE_COOLDOWN_MS,
          )
        }
        setResult({
          kind: 'error',
          text: error instanceof Error ? error.message : 'No se pudo registrar la asistencia.',
        })
      } finally {
        attendanceScanBusyRef.current = false
      }
    }, 900)

    return () => window.clearInterval(intervalId)
  }, [attendanceMode, faces, getDescriptor, recordAttendance, status, userId])

  const removeFace = async (id: string) => {
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser()
      if (userError || !user) throw new Error('Inicia sesión para eliminar una plantilla.')
      const { error } = await supabase
        .from('face_templates')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id)
      if (error) throw error
      setFaces((current) => current.filter((face) => face.id !== id))
      setResult({ kind: 'success', text: 'Plantilla eliminada de Supabase.' })
    } catch (error) {
      setResult({ kind: 'error', text: error instanceof Error ? error.message : 'No se pudo eliminar la plantilla.' })
    }
  }

  const signIn = async () => {
    setAuthBusy(true)
    setResult(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setAuthBusy(false)
    if (error) {
      setResult({ kind: 'error', text: error.message })
      return
    }
    await loadFaces()
  }

  const signOut = async () => {
    stopCamera()
    await supabase.auth.signOut()
    setUserId(null)
    setFaces([])
  }

  return (
    <main className="studio-shell simple-recognition">
      <header className="topbar">
        <a className="brand" href="#inicio" aria-label="Luma Vision, inicio">
          <span className="brand-mark"><ScanFace size={21} /></span>
          <span>LUMA<span className="brand-muted"> / VISION LAB</span></span>
        </a>
        <div className="topbar-right">
          {userId && <button className="help-link" onClick={signOut}><LogOut size={16} /> Cerrar sesión</button>}
          <a className="help-link" href="#privacidad"><CircleHelp size={16} /> Ayuda</a>
        </div>
      </header>

      {!userId && (
        <section className="workspace simple-workspace" aria-label="Inicio de sesión">
          <aside className="side-panel simple-panel">
            <div className="panel-heading"><span className="section-index">01 /</span><h2>Inicia sesión</h2></div>
            <label className="simple-name-label" htmlFor="auth-email">Correo electrónico</label>
            <input id="auth-email" className="simple-name-input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="correo@ejemplo.com" />
            <label className="simple-name-label" htmlFor="auth-password">Contraseña</label>
            <input id="auth-password" className="simple-name-input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Contraseña" />
            <button className="camera-button" onClick={signIn} disabled={authBusy || !email || !password}>
              <LogIn size={17} /> {authBusy ? 'Ingresando…' : 'Ingresar'}
            </button>
            {result && <p className={`simple-result ${result.kind}`} role="status">{result.text}</p>}
          </aside>
        </section>
      )}

      {userId && <>
      <section className="hero" id="inicio">
        <div className="eyebrow"><span /> RECONOCIMIENTO FACIAL</div>
        <h1>Reconoce un rostro.<br /><span>Así de simple.</span></h1>
        <p className="hero-copy">Activa la cámara, registra un nombre y comprueba si el rostro coincide.</p>
      </section>

      <section className="workspace simple-workspace" aria-label="Reconocimiento facial">
        <div className="camera-card">
          <div className="camera-topline">
            <div className="live-label"><span className={status === 'camera' ? 'status-dot active' : 'status-dot'} /> CÁMARA</div>
            <span className="camera-id">{status === 'camera' ? 'ACTIVA' : 'INACTIVA'} <span>·</span> SUPABASE</span>
          </div>
          <div className={`video-stage simple-video-stage ${status === 'camera' ? 'is-live' : ''}`}>
            <video ref={videoRef} className="camera-video" muted playsInline aria-label="Vista previa de la cámara" />
            {status !== 'camera' && <div className="camera-empty">
              <div className="scan-icon"><ScanFace size={35} strokeWidth={1.3} /></div>
              <p>{status === 'loading' ? 'Preparando cámara…' : 'La cámara está apagada'}</p>
              <span>{status === 'error' ? message : 'Pulsa el botón para empezar'}</span>
            </div>}
            <div className="corner corner-tl" /><div className="corner corner-tr" /><div className="corner corner-bl" /><div className="corner corner-br" />
            {status === 'camera' && <span className="frame-label">MIRA A LA CÁMARA</span>}
          </div>
          <div className="camera-footer">
            <div className="status-copy" aria-live="polite"><span className={status === 'camera' ? 'status-dot active' : 'status-dot'} />{message}</div>
          </div>
        </div>

        <aside className="side-panel simple-panel">
          <div className="panel-heading"><span className="section-index">01 /</span><h2>Control</h2></div>
          <div className="attendance-mode" role="group" aria-label="Modo de asistencia">
            <button
              className={`camera-button attendance-mode-button ${attendanceMode === 'entrada' ? 'selected' : 'simple-secondary-button'}`}
              onClick={() => setAttendanceMode('entrada')}
              aria-pressed={attendanceMode === 'entrada'}
            >
              <LogIn size={17} /> Marcar Entrada
            </button>
            <button
              className={`camera-button attendance-mode-button ${attendanceMode === 'salida' ? 'selected' : 'simple-secondary-button'}`}
              onClick={() => setAttendanceMode('salida')}
              aria-pressed={attendanceMode === 'salida'}
            >
              <LogOut size={17} /> Marcar Salida
            </button>
          </div>
          <p className="attendance-hint">Con la cámara activa, el rostro reconocido marcará automáticamente el modo seleccionado.</p>
          <button className="camera-button" onClick={status === 'camera' ? stopCamera : startCamera} disabled={status === 'loading'}>
            {status === 'camera' ? <X size={17} /> : <Camera size={17} />}
            {status === 'loading' ? 'Preparando…' : status === 'camera' ? 'Apagar cámara' : 'Activar cámara'}
          </button>
          <label className="simple-name-label" htmlFor="face-name">Nombre para registrar</label>
          <input id="face-name" className="simple-name-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Escribe un nombre" maxLength={50} />
          <button className="camera-button" onClick={registerFace} disabled={status !== 'camera' || busy}>
            <UserPlus size={17} /> Registrar rostro
          </button>
          {result && <p className={`simple-result ${result.kind}`} role="status">{result.text}</p>}
          <div className="simple-session-note" id="privacidad">
            <ShieldCheck size={18} />
            <p>El video no se guarda. Solo la plantilla facial numérica se consulta y almacena en tu cuenta de Supabase.</p>
          </div>
        </aside>
      </section>

      <section className="simple-roster" aria-labelledby="roster-title">
        <div className="simple-roster-heading">
          <div><span className="section-index">02 /</span><h2 id="roster-title">Rostros registrados</h2></div>
          <span className="simple-count">{faces.length} {faces.length === 1 ? 'rostro' : 'rostros'}</span>
        </div>
        {faces.length === 0 ? (
          <p className="simple-empty-roster">Todavía no hay rostros. Activa la cámara y registra el primero.</p>
        ) : (
          <ul className="simple-face-list">
            {faces.map((face) => <li className="simple-face-item" key={face.id}>
              <span className="simple-face-icon"><ScanFace size={17} /></span>
              <span className="simple-face-name">{face.name}</span>
              <button className="simple-remove-button" onClick={() => removeFace(face.id)} aria-label={`Eliminar a ${face.name}`}><Trash2 size={15} /></button>
            </li>)}
          </ul>
        )}
      </section>

      <section className="attendance-history" aria-labelledby="attendance-title">
        <div className="simple-roster-heading">
          <div><span className="section-index">03 /</span><h2 id="attendance-title">Asistencia de hoy</h2></div>
          <span className="simple-count">{attendanceLogs.length} {attendanceLogs.length === 1 ? 'registro' : 'registros'}</span>
        </div>
        {attendanceLoading ? (
          <p className="simple-empty-roster">Cargando historial…</p>
        ) : attendanceLogs.length === 0 ? (
          <p className="simple-empty-roster">Todavía no hay entradas ni salidas registradas hoy.</p>
        ) : (
          <div className="attendance-table-wrap">
            <table className="attendance-table">
              <thead>
                <tr><th>Persona</th><th>Evento</th><th>Hora</th></tr>
              </thead>
              <tbody>
                {attendanceLogs.map((log) => (
                  <tr key={log.id}>
                    <td>{log.person_name}</td>
                    <td><span className={`attendance-event ${log.event_type}`}>{log.event_type}</span></td>
                    <td>{new Date(log.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      </>}
      <footer className="site-footer"><span>LUMA VISION LAB <span className="footer-dot">·</span> DEMO SEGURA</span><span>PLANTILLAS EN SUPABASE</span></footer>
    </main>
  )
}
