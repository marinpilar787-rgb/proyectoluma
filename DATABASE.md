# PostgreSQL para Luma Vision

El proyecto ya incluye Supabase JS y un cliente de Supabase. Supabase proporciona PostgreSQL administrado y el sistema de sesión que usa el callback de autenticación de la app. La migración crea `public.face_templates` para guardar el nombre y el descriptor numérico de 128 posiciones producido por el reconocimiento facial.

## Pasos para configurarlo

1. Crea un proyecto en [Supabase](https://supabase.com/) y guarda la contraseña de base de datos en un administrador de contraseñas. No la pongas en el código.
2. En el panel del proyecto, abre **SQL Editor → New query**.
3. Copia y ejecuta el contenido de `supabase/migrations/202611260001_create_face_templates.sql`.
4. En **Project Settings → API** (o **Data API**), copia la URL del proyecto y la clave publicable (`anon` en proyectos antiguos). Nunca uses `service_role` en el navegador.
5. Crea `.env.local` en la raíz del proyecto a partir de `.env.example` y pega esos dos valores.
6. Configura **Authentication → URL Configuration**. Añade la URL local, normalmente `http://localhost:3000`, a Site URL y `http://localhost:3000/auth/callback` a Redirect URLs.
7. Ejecuta `pnpm install` y luego `pnpm dev`. Abre `http://localhost:3000`.
8. Antes de que la app pueda insertar y leer datos, el usuario debe iniciar sesión con Supabase Auth. La tabla tiene Row Level Security (RLS): cada usuario autenticado solo puede leer, insertar y eliminar sus propias plantillas.

## Verificar la tabla

En Supabase abre **Table Editor → face_templates**. Al registrar una plantilla cuando la aplicación esté conectada y el usuario haya iniciado sesión, aparecerán una fila por rostro y su `user_id`. También puedes comprobar las políticas en **Authentication → Policies**.

## Notas sobre los datos

- `descriptor` es una plantilla biométrica derivada del rostro, no una imagen, pero sigue siendo un dato sensible. Limita el acceso, pide consentimiento y define cuánto tiempo conservarlo.
- El video y la imagen no se guardan en esta tabla. Los archivos JSON de `personas/` son ejemplos locales preexistentes y no se importan automáticamente.
- La migración restringe las operaciones a usuarios autenticados mediante RLS. No desactives RLS ni publiques una clave `service_role` en `NEXT_PUBLIC_*`.
- Esta entrega crea el esquema de PostgreSQL y documenta su configuración. El flujo actual de la interfaz aún guarda y lee archivos JSON elegidos por el usuario; hace falta conectar sus acciones de registrar/listar/eliminar con `face_templates` y completar la pantalla de inicio de sesión antes de que la interfaz persista ahí.
