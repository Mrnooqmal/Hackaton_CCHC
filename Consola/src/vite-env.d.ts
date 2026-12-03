/// <reference types="vite/client" />

interface ImportMetaEnv {
    /** Dirección de la API de la consola. Ver docs/consola-login.md. */
    readonly VITE_API_CONSOLA?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
