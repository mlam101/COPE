'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {window:{},document:{body:{},documentElement:{},getElementById:()=>null},
  MutationObserver: class { disconnect(){} observe(){} }};
vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/shared/locale.js'),'utf8'),context);
const locale = context.window.Locale;
test('French dashboard, HUD, shot notes and accessible upcoming duel labels',()=>{
  locale.use('fr');
  for(const [text,expected] of [
    ['· crouch · flashed · spray #3','· accroupi · aveuglé · rafale nº 3'],
    ['smoke grenade · 100 HP','grenade fumigène · 100 PV'],
    ['Braked without an observed opposite press (25 ms sous le seuil)','Freinage sans touche opposée détectée (25 ms sous le seuil)'],
    ['Tagged slowdown · 1 shot','Freinage après impact · 1 tir'],
    ['Watch duel #17 · R7 · 14:32 · Won · Lost · First shot Airborne, 0/3 in window, 0 unknown',
      'Voir le duel nº 17 · M7 · 14:32 · Won · Perdu · Premier tir en l’air, 0/3 dans la zone, 0 inconnus'],
    ['#17 · R7','#17 · M7'],['R7','M7'],['KaiR0N-','KaiR0N-'],
  ]) assert.equal(locale.translate(text),expected);
});
test('English badges, teams and independent time following',()=>{
  locale.use('en');
  for(const [text,expected] of [['● SOUS LE SEUIL','● WITHIN LIMIT'],['✕ AU-DESSUS','✕ ABOVE LIMIT'],
    ['Syncro CS2','CS2 sync'],['Autres profils','Other profiles'],['Équipe 2','Team 2'],
    ['de_cache · 21 manches · 11 joueurs · analyse enregistrée','de_cache · 21 rounds · 11 players · saved analysis']])
    assert.equal(locale.translate(text),expected);
});
test('playback speed uses the local decimal separator in both windows',()=>{
  locale.use('fr');
  assert.equal(locale.translate('Lecture · 0.25×'),'Lecture · 0,25×');
  assert.equal(locale.translate('donk · Round 3 · 0.125× speed'),'donk · Manche 3 · 0,125×');
  locale.use('en');
  assert.equal(locale.translate('Lecture · 0,25×'),'Playback · 0.25×');
  assert.equal(locale.translate('Lecture · 1×'),'Playback · 1×');
});
test('dashboard, menus and canvas share the English source and French catalog', () => {
  const { text } = require('../src/i18n/messages');
  for (const [en, fr] of [
    ['Demo history', 'Historique des démos'], ['Find a duel', 'Chercher un duel'], ['Goals', 'Objectifs'],
    ['Spread', 'Dispersion'], ['Economy', 'Économie'], ['Add folders', 'Ajouter des dossiers'],
    [' HP', ' PV'], ['Remove these {count} demos from the index?', 'Retirer ces {count} démos de l’index ?'],
  ]) {
    assert.equal(text(en, 'fr'), fr);
    assert.equal(text(en, 'en'), en);
  }
  assert.equal(text('constructor', 'fr'), 'constructor');
});
test('comparison and live playback messages survive a language round trip', () => {
  const cases = [
    ['Add demos…', 'Ajouter des démos…'],
    ['Add folders…', 'Ajouter des dossiers…'],
    ['Timelines ready · 8/10 · 2 failed', 'Courbes prêtes · 8/10 · 2 en échec'],
    ['71 duels for donk', '71 duels pour donk'],
    ['de_cache · 21 rounds · 10 players · saved analysis', 'de_cache · 21 manches · 10 joueurs · analyse enregistrée'],
    ['24 head hits', '24 impacts à la tête'],
    ['Next duel #18', 'Prochain duel nº 18'],
    ['Selecting camera · donk', 'Sélection de la caméra · donk'],
  ];
  for (const code of ['fr','en','fr']) {
    locale.use(code);
    for (const [en,fr] of cases) assert.equal(locale.translate(en), code === 'fr' ? fr : en);
  }
});
