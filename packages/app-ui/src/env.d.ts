// The apps build this package with Vite, which replaces import.meta.env.DEV (their vite/client types say the same).
interface ImportMetaEnv {
  readonly DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
