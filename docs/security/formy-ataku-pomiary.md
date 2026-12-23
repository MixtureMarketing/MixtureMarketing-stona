# Formy ataku: przyrząd pomiaru MIX-1817 (dane Cloudflare Access)

Chronione: żadne dane Access (token usługi, ciasteczko sesji) w plikach pomiarów w repo.
Testy: `tests/scripts/pomiarySekrety*.test.ts` (Id formy jest w nazwie testu).

| Id  | Forma                                                | Oczekiwane                          | Test            |
| --- | ---------------------------------------------------- | ----------------------------------- | --------------- |
| F1  | JWT spakowany gzip w pliku `.json`                   | skan: `ARCHIWUM`                    | odbior          |
| F2  | JWT w UTF-16                                         | skan: `NIE_UTF8`                    | odbior          |
| F3  | dowiązanie w skanie do pliku z JWT                   | skan: `NIECZYTELNY`                 | odbior          |
| H1  | katalog surowy: podkatalog repo                      | odmowa rc 2, nic nie powstaje       | odbior, mix2761 |
| H2  | katalog główny repo                                  | odmowa                              | odbior          |
| H3  | ścieżka względna `surowe`                            | odmowa                              | odbior, mix2761 |
| H4  | ścieżka względna `../poza`                           | odmowa                              | odbior          |
| H5  | `-` przy `OLDPWD` w repo                             | odmowa                              | odbior          |
| H6  | ścieżka względna przy `CDPATH`                       | odmowa                              | odbior          |
| H7  | dowiązanie spoza repo do repo                        | odmowa                              | odbior          |
| H8  | `..` wracające do repo                               | odmowa                              | odbior          |
| H9  | nazwa od myślnika `-p`                               | odmowa                              | odbior          |
| H10 | w repo poza bieżącym katalogiem                      | odmowa                              | odbior          |
| H11 | brak repo git                                        | odmowa                              | odbior, mix2761 |
| H12 | `GIT_DIR`, `GIT_WORK_TREE` innego repo               | odmowa jak H1                       | odbior          |
| H13 | dowiązanie wiszące do repo                           | odmowa                              | mix2761         |
| H14 | katalog `/`                                          | odmowa                              | mix2761         |
| H15 | rodzic katalogu jest plikiem                         | odmowa, jedna linia                 | mix2761         |
| T1  | istniejący katalog poza repo                         | przechodzi, prawa 0700              | odbior          |
| T2  | nieistniejący poza repo                              | utworzony, przechodzi               | odbior          |
| T3  | `<repo>-surowe`                                      | przechodzi                          | odbior          |
| T4  | spacja w nazwie                                      | przechodzi                          | odbior          |
| T5  | `CDPATH` i ścieżka bezwzględna                       | przechodzi                          | odbior          |
| T6  | dowiązanie spoza repo do katalogu spoza repo         | przechodzi                          | odbior          |
| N1  | obiekt z polem `name`/`key`/`header`                 | znika w całości                     | odbior          |
| N2  | para `[nazwa, wartość]`                              | znika w całości                     | odbior          |
| N3  | nazwa zakodowana albo z odstępami, wartość nie-napis | znika w całości                     | mix2761         |
| N4  | `responseHeadersText`                                | klucz znika                         | mix2761         |
| E1  | katalog repo jest plikiem                            | rc 1, jedna linia                   | odbior          |
| E2  | rodzic katalogu repo jest plikiem                    | rc 1, jedna linia                   | odbior          |
| E3  | cel zapisu jest katalogiem                           | rc 1, reszta zapisana, skan biegnie | odbior          |
| E4  | katalog repo bez prawa zapisu                        | rc 1, jedna linia                   | odbior          |
| E5  | JSON `null`                                          | pominięty z powodem                 | odbior          |
| E6  | JSON liczba                                          | pominięty z powodem                 | odbior          |
| E7  | JSON tablica                                         | pominięty z powodem                 | odbior          |
| E8  | cel jest dowiązaniem do pliku                        | odmowa, cel nietknięty              | odbior          |
| E9  | cel jest dowiązaniem wiszącym                        | odmowa, cel nie powstaje            | odbior          |
| E10 | cel jest dowiązaniem twardym                         | odmowa, drugi plik nietknięty       | mix2761         |
| E11 | cel istnieje i jest dłuższy                          | nadpisany bez resztek               | mix2761         |
| E12 | cel to FIFO                                          | odmowa bez blokady                  | mix2761         |
| E13 | korzeń raportu to wpis z danymi Access               | rc 1, nic nie zapisane              | mix2761         |

Zakres i ryzyka przyjęte:

- katalog surowy w INNYM repo git (także zagnieżdżonym albo nadrzędnym) nie jest odrzucany;
- wyścig między sprawdzeniem a użyciem katalogu i montowania `bind` są poza zakresem;
- nazwy inne niż `cookie`/`set-cookie` i wzorce `WZORCE` (np. `Authorization` z nieprzezroczystą
  wartością) zostają w oczyszczonym raporcie.
