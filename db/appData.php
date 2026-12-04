<?php

class DataCommand {

  // Co se posílá při startu aplikace – všechno vytažené z originálu
  // nástroji v tools/ (data/README.md):
  //
  // - `global`  – výchozí stav: životy, klávesy originálu, TOP FIVE KILLERS
  //               (tools/mkglobal.py)
  // - `screen`  – font, logo, zabalený panel, texty menu a běžící text
  //               (tools/dumpscreen.py)
  // - `sprites` – sprity hry 24×16 a 16×8, všechny čtyři kusy každého
  //               (tools/dumpsprites.py)
  // - `tape`    – šest bloků kazety, jak znějí, a tři hlavičky (tools/mktape.py)
  // - `loading` – blok SCREEN z kazety a data zavaděče ARNOLD (tools/mktape.py)
  // - `levels`  – druhy nepřátel, jejich dráhy a skript úrovní (tools/dumplevels.py)
  // - `music`   – data přehrávače AY (tools/dumpmusic.py)
  //
  // Musí tu být **každý** soubor, který si některý model bere přes
  // loadDataFiles(): co tu chybí, není v localStorage a model si to pokaždé
  // stahuje zvlášť (`dataFiles.data`) – a kde ten požadavek neprojde, aplikace
  // skončí chybou (ostrý server 2026-12-04: `levels` a `music` tu chyběly).
  var $files = ['global', 'screen', 'sprites', 'tape', 'loading', 'levels', 'music'];

  public function execute($postData) {
    $result = [];
    foreach ($this->files as $file) {
      $fileName = 'data/'.$file.'.json';
      if (!is_file($fileName)) {
        // optional data files (those a later milestone adds) arrive as null
        $result[$file] = null;
        continue;
      }
      $dataJSON = file_get_contents($fileName);
      try {
        $result[$file] = json_decode($dataJSON, false, 512, JSON_THROW_ON_ERROR);
      }
      catch (\JsonException $exception) {
        $result[$file] = ['error' => ['message' => $exception->getMessage()]];
      }
    }

    // Nejvyšší skóre ze síně slávy. Data hry na databázi nesmějí záviset:
    // když databáze chybí nebo neodpovídá, hra se spustí s nulou (bez toho
    // spadla celá odpověď a aplikace skončila na „Game data could not be
    // loaded", 2026-12-02).
    $result['hiScore'] = 0;
    try {
      $mysqli = new mysqli($GLOBALS['dbHostname'], $GLOBALS['dbUser'], $GLOBALS['dbPassword'], $GLOBALS['dbName']);
      $data = $mysqli->query('SELECT `score` FROM `rg_fr_hallOfFame` ORDER BY `score` DESC LIMIT 1');
      $mysqli->close();
      if ($data && ($row = $data->fetch_object())) {
        $result['hiScore'] = $row->score;
      }
    }
    catch (\Throwable $exception) {
      error_log('appData: hall of fame unavailable: '.$exception->getMessage());
    }

    return $result;
  } // execute

} // class DataCommand
