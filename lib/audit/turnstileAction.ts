// Akcja Turnstile audytu na żywo (MIX-2410, Z4, A17). Jedno źródło dla frontu (widget kreatora
// audytu nadaje ją przy renderze) i serwera (siteverify musi ją zwrócić, inaczej 403
// `captcha: action`). Czysty TS bez zależności.
export const AUDIT_TURNSTILE_ACTION = 'audit_run';
