import { FaceRecognitionStudio } from '@/components/face-recognition-studio'
import { createClient } from '@/lib/supabase/server'

export default async function Page() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  return <FaceRecognitionStudio initialUserId={user?.id ?? null} />
}
