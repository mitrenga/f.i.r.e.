<?php
  $appName = 'F.I.R.E.';
  $appDescription = 'Play F.I.R.E. online for free in your browser. Faithful remake of the 1988 ZX Spectrum shoot \'em up by František Fuka (Fuxoft), no download required.';
  $appPrefix = 'fr';
  $appNoscript =
    '<h1>F.I.R.E.</h1>'.
    '<p>F.I.R.E. (Fast, Ingenious and Risky Elimination) is a 1988 ZX Spectrum shoot \'em up written by '.
    'František Fuka (Fuxoft), with music for the AY chip of the Spectrum 128. A lone ship flies against '.
    'waves of enemies, collects the bonuses they leave behind and turns them into speed, multiple shots, '.
    'a laser or a shield.</p>'.
    '<p>This is a faithful remake that runs directly in your web browser. '.
    'There is nothing to install and nothing to download — just open the page and play. '.
    'Please enable JavaScript to start the game.</p>'.
    '<p><a href="about">More about F.I.R.E. and this remake</a></p>';
  $appOpenGraph = [
    'image' => 'images/poster.png',
  ];
  $appJsonLd = [
    'genre' => 'Shooter',
    'isBasedOn' => [
      '@type' => 'VideoGame',
      'name' => 'F.I.R.E.',
      'author' => [
        ['@type' => 'Person', 'name' => 'František Fuka'],
      ],
      'datePublished' => '1988',
      'gamePlatform' => 'ZX Spectrum',
    ],
  ];
  require_once 'config/config.php';
  require_once 'app/svision/php/main.php';
