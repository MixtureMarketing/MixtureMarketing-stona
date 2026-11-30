// Zgoda marketingowa audytu na żywo (MIX-2447, Z2, decyzja P4 = A): osobne, nieobowiązkowe
// i domyślnie puste pole w E4. Jedno źródło treści dla frontu (etykieta pola w kreatorze audytu)
// i serwera (capture-lead zapisuje w D1 skrót SHA-256 DOKŁADNIE tej treści i czas zgody).
// Ostateczne brzmienie przyjdzie z Z10: zmiana treści = zmiana skrótu zapisanego przy nowych
// zgodach, stare wiersze zachowują skrót treści, na którą się zgodzono. Czysty TS bez zależności.
export const TRESC_ZGODY_MARKETINGOWEJ = 'Chcę dostawać porady o stronach i marketingu';
