// MIX-2585 (K5): atrapa `react-scan` dla scripts/zrzuty-z15.mjs. index.tsx w trybie dev ładuje
// nakładkę react-scan (import.meta.env.DEV); zbudowana strona jej nie ma, więc zrzuty i axe
// robimy bez niej: serwer Vite skryptu podmienia moduł na tę atrapę (resolve.alias).
export const scan = () => {};
