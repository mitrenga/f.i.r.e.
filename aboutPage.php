<?php

require_once 'app/svision/php/abstractAboutPage.php';

/**
 * The /about page: the story of the original F.I.R.E. and of this remake.
 */
class AboutPage extends AbstractAboutPage {

  protected function aboutData() {
    return [
      'image' => 'images/cover.png',
      'sections' => [
        [
          'heading' => 'The original game (1988)',
          'html' =>
            '<p>F.I.R.E. — Fast, Ingenious and Risky Elimination — was written in 1988 for the ZX Spectrum by '.
            'František Fuka (Fuxoft), who did its program, graphics, sound and music; by his own account in the '.
            'game\'s scrolling message, in about three weeks. It is a shoot \'em up: a ship flies through a field '.
            'of stars against waves of enemies, and the bonuses they leave behind can be turned, with the SELECT '.
            'key, into speed, multiple shots, a laser or a shield.</p>'.
            '<p>The game runs on the 48K Spectrum with the beeper and on the Spectrum 128 with music and effects '.
            'for its AY sound chip.</p>',
        ],
        [
          'heading' => 'This remake',
          'html' =>
            '<p>This is a faithful remake of the 128K version, rewritten for the web browser rather than emulated. '.
            'Its graphics come from the original program and what it draws is checked against the original byte '.
            'for byte. The high scores are kept in a hall of fame on the server.</p>'.
            '<p>It runs directly in your browser — nothing to install, nothing to download. Keyboard '.
            '(the arrow keys, space and enter, or keys of your own), touch controls and gamepads are supported.</p>'.$this->installNote(),
        ],
      ],
      'links' => [
        ['label' => 'F.I.R.E. at Spectrum Computing', 'url' => 'https://spectrumcomputing.co.uk/entry/1766'],
        ['label' => 'Fuxoft — the website of František Fuka', 'url' => 'https://www.fuxoft.cz/'],
      ],
      'footer' =>
        '<p>An unofficial fan remake. The original game and its artwork belong to their author, František Fuka (Fuxoft).</p>',
    ];
  } // aboutData

} // AboutPage
