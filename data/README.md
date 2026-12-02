# Data vytažená z originálu

Commituje se. Každý soubor má nástroj, který ho vyrobí — jinak by to nebyl
podklad, ale ruční práce. Vstupem je paměť na vstupu do hry z kazety na 128K
(`build/fire128.bin`, `tools/mksnapshot.sh`) a kazeta sama.

| soubor | co v něm je | vyrábí |
|---|---|---|
| `screen.json` | font hry (98 znaků od kódu `$1E`), logo `FIRE` (2048 B horní třetiny), **zabalený panel** (hlavička + obraz rozbalovače `$68B6`), proud textů menu a běžící text s fází čítače; texty konce hry `over` (`GAME OVER!`, běžící text, `TOP FIVE KILLERS:` a adresy pěti řádků tabulky) | `tools/dumpscreen.py` |
| `sprites.json` | sprity hry: 82 velkých 24×16 (`$81C0`, kus 48 B) a 7 malých 16×8 (`$8000`, kus 16 B), **všechny čtyři kusy každého** v pořadí bajtů, v jakém je bere kreslicí rutina `$FA88` | `tools/dumpsprites.py` |
| `global.json` | výchozí stav: životy (operand `$ECAD`), šest kláves originálu (`$FB59`), zprávy řádku `Message:` – start života, výbava, konec štítu, smrt, zásah s cheatem (operandy `LD HL,nn` v kódu), tabulka `TOP FIVE KILLERS` (`$C307`) | `tools/mkglobal.py` |
| `levels.json` | **data pravidel**: tabulka 72 druhů nepřátel s drahami a skript čtyř úrovní – jeden úsek paměti `$DA6A`–`$E799` (3376 B, base64) s adresou začátku, protože ukazatele v něm míří do paměti originálu a dráhy se sdílejí; k tomu začátky úrovní a operandy bosse (100 zásahů, 5000 bodů) | `tools/dumplevels.py` |
| `music.json` | **data přehrávače AY**: jeden úsek paměti `$C3E6`–`$D308` (3875 B, base64) s adresou začátku – proměnné přehrávače, tabulka period, 14 hlaviček skladeb (0–10 efekty hry, 12 hudba menu, 13 hudba konce hry) a jejich stopy, obálky a ozdoby; kód přehrávače uvnitř úseku je vynulovaný. K tomu 25 bajtů začátku ROM (`rom`, `$0000`–`$0018`) – přehrávač jimi ohýbá tóny stop bez ozdoby – a výchozí `($FFFD)` | `tools/dumpmusic.py` |
| `tape.json` | šest bloků kazety, jak znějí (časování ROM, délky, pauzy), a bajty tří hlaviček | `tools/mktape.py` |
| `loading.json` | blok `SCREEN` tak, jak leží na pásce (rutina + zabalený úvodní obrázek, invertované), stránka `$FC00` paměti zavaděče ARNOLD (stav odpočtu, font číslic) a jeho nápis | `tools/mktape.py` |

Co v datech **není**: BASIC s ochranou a program `FIRE CODE` (LOAD TAPE je
hraje jako šum). Běžící text menu je celý, jak je v originálu.
