// Conexión con la base de datos (Supabase). La llave "publishable" es pública por diseño:
// solo permite lo que dejan las reglas de supabase/schema.sql (registrar y leer reseñas aprobadas).
// Si se dejan vacías, el sitio funciona como antes (correo/WhatsApp) sin guardar nada.
export const SUPABASE_URL = 'https://ganofjxrhjkefkfuojft.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_IoK4_6m3IkYwlseuRkGAXg_Wi6JGIvD';

// Copia por correo de cada contacto y reseña (FormSubmit). La 1.ª vez hay que activarlo
// desde el correo principal; las copias (cc) llegan solas después.
export const NOTIFY_TO = 'erickddp620@gmail.com';
export const NOTIFY_CC = 'aerorenovables@gmail.com';
