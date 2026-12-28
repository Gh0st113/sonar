// Tests unitaires de lib/temps.mjs : changements d'heure à Paris (été/hiver), passage d'année et dates invalides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MINUTE_MS, HEURE_MS, JOUR_MS, SEMAINE_MS,
  iso, jourUTC, midi, jourParis, heureParis, parisVersUtc, dateHeureParisVersUtc,
} from '../../../plugin/dashboard/lib/temps.mjs';

test('constantes et helpers simples (iso, jourUTC, midi, jourParis, heureParis)', () => {
  assert.equal(MINUTE_MS, 60_000);
  assert.equal(HEURE_MS, 3_600_000);
  assert.equal(JOUR_MS, 86_400_000);
  assert.equal(SEMAINE_MS, 7 * 86_400_000);
  const t = Date.parse('2026-12-31T23:30:00Z');
  assert.equal(iso(t), '2026-12-31T23:30:00.000Z');
  assert.equal(jourUTC(t), '2026-12-31');
  assert.equal(jourParis(t), '2027-01-01');
  assert.equal(heureParis(t), 0); // et non 24
  assert.equal(heureParis('2026-12-31T22:59:59Z'), 23);
  assert.equal(heureParis(t, 'Asia/Kolkata'), 5);
  assert.equal(jourParis('2026-12-31T22:59:59Z'), '2026-12-31');
  assert.equal(midi('2026-06-15'), Date.parse('2026-06-15T12:00:00Z'));
});

test('passage à l’heure d’été à Paris (2026-03-29 : 01:59 CET → 03:00 CEST, 02:30 inexistant)', () => {
  // Avant 01:00Z (02:00 CET) = UTC+1 ; à partir de 01:00Z (03:00 CEST) = UTC+2
  assert.equal(jourParis('2026-03-28T22:59:59Z'), '2026-03-28');
  assert.equal(jourParis('2026-03-28T23:00:00Z'), '2026-03-29');

  // parisVersUtc depuis 2026-03-28T23:30Z (00:30 Paris le 29/03) : 02:30 n'existe pas dans les 24 h → null
  const baseVeille = Date.parse('2026-03-28T23:30:00Z');
  assert.equal(parisVersUtc(baseVeille, 1, 30), Date.parse('2026-03-29T00:30:00Z'));
  assert.equal(parisVersUtc(baseVeille, 2, 30), null);
  assert.equal(parisVersUtc(baseVeille, 3, 0), Date.parse('2026-03-29T01:00:00Z'));
  // 04:00 Paris est seulement 3 h 30 après 00:30 Paris (la nuit ne dure que 23 h)
  assert.equal(parisVersUtc(baseVeille, 4, 0), Date.parse('2026-03-29T02:00:00Z'));

  // Depuis 00:45Z (01:45 CET), la fenêtre de 24 h atteint 02:30 le lendemain (30/03, CEST = UTC+2)
  assert.equal(parisVersUtc(Date.parse('2026-03-29T00:45:00Z'), 2, 30), Date.parse('2026-03-30T00:30:00Z'));

  // dateHeureParisVersUtc sur 2026-03-29
  const base = Date.parse('2026-03-28T12:00:00Z');
  assert.equal(dateHeureParisVersUtc(base, 3, 29, 1, 30), Date.parse('2026-03-29T00:30:00Z'));
  assert.equal(dateHeureParisVersUtc(base, 3, 29, 2, 30), null);
  assert.equal(dateHeureParisVersUtc(base, 3, 29, 3, 0), Date.parse('2026-03-29T01:00:00Z'));
  assert.equal(dateHeureParisVersUtc(base, 3, 29, 12, 0), Date.parse('2026-03-29T10:00:00Z'));
});

test('retour à l’heure d’hiver à Paris (2026-10-25 : 02:59 CEST → 02:00 CET, heure ambiguë)', () => {
  // 00:30Z = 02:30 CEST (1er passage) ; 01:30Z = 02:30 CET (2e passage)
  const avantPremier = Date.parse('2026-10-24T22:00:00Z');
  const entreDeux = Date.parse('2026-10-25T00:45:00Z');
  assert.equal(parisVersUtc(avantPremier, 2, 30), Date.parse('2026-10-25T00:30:00Z'));
  assert.equal(parisVersUtc(entreDeux, 2, 30), Date.parse('2026-10-25T01:30:00Z'));

  const baseVeille = Date.parse('2026-10-24T12:00:00Z');
  assert.equal(dateHeureParisVersUtc(baseVeille, 10, 25, 2, 30), Date.parse('2026-10-25T00:30:00Z'));
  assert.equal(dateHeureParisVersUtc(entreDeux, 10, 25, 2, 30), Date.parse('2026-10-25T01:30:00Z'));
  assert.equal(dateHeureParisVersUtc(baseVeille, 10, 25, 12, 0), Date.parse('2026-10-25T11:00:00Z'));
});

test('passage d’année (2026-12-31 soir UTC → 2027-01-01 Paris)', () => {
  // Base encore en 2026 UTC et en 2026 Paris → cible 2027-01-01 00:30 Paris = 2026-12-31T23:30:00Z
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2026-12-29T10:00:00Z'), 1, 1, 0, 30),
    Date.parse('2026-12-31T23:30:00Z'),
  );
  // Base déjà le 2027-01-01 à Paris (00:15) mais encore le 2026-12-31 en UTC (23:15Z)
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2026-12-31T23:15:00Z'), 1, 1, 0, 30),
    Date.parse('2026-12-31T23:30:00Z'),
  );
  // 2027-01-01 00:15 déjà passé à 23:15Z : n'est plus dans les 14 jours futurs → null
  assert.equal(dateHeureParisVersUtc(Date.parse('2026-12-31T23:15:00Z'), 1, 1, 0, 15), null);
});

test('dates impossibles, heures hors bornes et fenêtre de 14 jours', () => {
  const base = Date.parse('2026-02-25T10:00:00Z');
  assert.equal(dateHeureParisVersUtc(base, 2, 30, 12, 0), null); // 30 février impossible
  assert.equal(dateHeureParisVersUtc(base, 2, 29, 12, 0), null); // 2026 non bissextile
  assert.equal(dateHeureParisVersUtc(Date.parse('2028-02-25T10:00:00Z'), 2, 29, 12, 0),
    Date.parse('2028-02-29T11:00:00Z')); // 2028 bissextile
  assert.equal(dateHeureParisVersUtc(base, 13, 1, 12, 0), null);
  assert.equal(dateHeureParisVersUtc(base, 3, 0, 12, 0), null);
  assert.equal(dateHeureParisVersUtc(base, 3, 2, 25, 0), null);
  assert.equal(parisVersUtc(base, 25, 0), null);
  // Au-delà de 14 jours → null
  assert.equal(dateHeureParisVersUtc(base, 3, 12, 12, 0), null);
  // Chaîne illisible sur midi
  assert.equal(Number.isNaN(midi('pas-une-date')), true);
});

test('America/New_York (#98) : DST mars/novembre et passage d’année', () => {
  const ny = 'America/New_York';
  // Passage d'année : 2027-01-01T03:30Z = 2026-12-31 22:30 EST à New York
  assert.equal(jourParis('2027-01-01T03:30:00Z', ny), '2026-12-31');
  assert.equal(jourParis('2027-01-01T05:00:00Z', ny), '2027-01-01');
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2027-01-01T03:00:00Z'), 12, 31, 23, 30, ny),
    Date.parse('2027-01-01T04:30:00Z'),
  );
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2027-01-01T03:00:00Z'), 1, 1, 0, 30, ny),
    Date.parse('2027-01-01T05:30:00Z'),
  );

  // Printemps 2026-03-08 : 01:59 EST (06:59Z) → 03:00 EDT (07:00Z), 02:30 inexistant → null
  const avantMars = Date.parse('2026-03-08T05:30:00Z'); // 00:30 EST
  assert.equal(parisVersUtc(avantMars, 1, 30, ny), Date.parse('2026-03-08T06:30:00Z'));
  assert.equal(parisVersUtc(avantMars, 2, 30, ny), null);
  assert.equal(parisVersUtc(avantMars, 3, 0, ny), Date.parse('2026-03-08T07:00:00Z'));
  const baseMars = Date.parse('2026-03-07T12:00:00Z');
  assert.equal(dateHeureParisVersUtc(baseMars, 3, 8, 1, 30, ny), Date.parse('2026-03-08T06:30:00Z'));
  assert.equal(dateHeureParisVersUtc(baseMars, 3, 8, 2, 30, ny), null);
  assert.equal(dateHeureParisVersUtc(baseMars, 3, 8, 3, 0, ny), Date.parse('2026-03-08T07:00:00Z'));

  // Automne 2026-11-01 : 01:59 EDT (05:59Z) → 01:00 EST (06:00Z), 01:30 doublée (05:30Z puis 06:30Z)
  const avantNov = Date.parse('2026-11-01T04:00:00Z'); // 00:00 EDT
  const entreDeux = Date.parse('2026-11-01T05:45:00Z'); // 01:45 EDT (après 1er 01:30, avant 2e 01:30)
  assert.equal(parisVersUtc(avantNov, 1, 30, ny), Date.parse('2026-11-01T05:30:00Z'));
  assert.equal(parisVersUtc(entreDeux, 1, 30, ny), Date.parse('2026-11-01T06:30:00Z'));
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2026-10-31T12:00:00Z'), 11, 1, 1, 30, ny),
    Date.parse('2026-11-01T05:30:00Z'),
  );
  assert.equal(dateHeureParisVersUtc(entreDeux, 11, 1, 1, 30, ny), Date.parse('2026-11-01T06:30:00Z'));
});

test('fuseaux demi-heure, quart d’heure et extrêmes (#98) : Kolkata, Kathmandu, Kiritimati', () => {
  // Asia/Kolkata (+05:30)
  assert.equal(jourParis('2026-06-15T18:30:00Z', 'Asia/Kolkata'), '2026-06-16');
  assert.equal(
    parisVersUtc(Date.parse('2026-06-15T04:00:00Z'), 10, 0, 'Asia/Kolkata'),
    Date.parse('2026-06-15T04:30:00Z'),
  );
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2026-06-14T12:00:00Z'), 6, 15, 10, 0, 'Asia/Kolkata'),
    Date.parse('2026-06-15T04:30:00Z'),
  );

  // Asia/Kathmandu (+05:45)
  assert.equal(jourParis('2026-06-15T18:15:00Z', 'Asia/Kathmandu'), '2026-06-16');
  assert.equal(
    parisVersUtc(Date.parse('2026-06-15T04:00:00Z'), 10, 0, 'Asia/Kathmandu'),
    Date.parse('2026-06-15T04:15:00Z'),
  );
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2026-06-14T12:00:00Z'), 6, 15, 10, 0, 'Asia/Kathmandu'),
    Date.parse('2026-06-15T04:15:00Z'),
  );

  // Pacific/Kiritimati (+14:00) : 2026-12-31T10:00Z est déjà le 2027-01-01 00:00 local
  assert.equal(jourParis('2026-12-31T09:59:59Z', 'Pacific/Kiritimati'), '2026-12-31');
  assert.equal(jourParis('2026-12-31T10:00:00Z', 'Pacific/Kiritimati'), '2027-01-01');
  assert.equal(
    parisVersUtc(Date.parse('2026-12-31T09:00:00Z'), 0, 30, 'Pacific/Kiritimati'),
    Date.parse('2026-12-31T10:30:00Z'),
  );
  assert.equal(
    dateHeureParisVersUtc(Date.parse('2026-12-31T09:00:00Z'), 1, 1, 0, 30, 'Pacific/Kiritimati'),
    Date.parse('2026-12-31T10:30:00Z'),
  );
});

test('parisVersUtc journée de 25 h et garde NaN / non-entiers (#98)', () => {
  // Journée de 25 h en America/New_York (2026-11-01) : à 00:00:30 EDT (04:00:30Z), le prochain 00:00 est 24 h 59 m 30 s
  // plus tard (2026-11-02T05:00:00Z, EST)
  assert.equal(
    parisVersUtc(Date.parse('2026-11-01T04:00:30Z'), 0, 0, 'America/New_York'),
    Date.parse('2026-11-02T05:00:00Z'),
  );
  // Entrées NaN ou non-entières → null sans lever RangeError
  const base = Date.parse('2026-06-15T10:00:00Z');
  assert.equal(parisVersUtc(NaN, 12, 0), null);
  assert.equal(parisVersUtc(base, NaN, 0), null);
  assert.equal(parisVersUtc(base, 12, NaN), null);
  assert.equal(parisVersUtc(base, 12.5, 0), null);
  assert.equal(dateHeureParisVersUtc(NaN, 6, 16, 12, 0), null);
  assert.equal(dateHeureParisVersUtc(base, NaN, 16, 12, 0), null);
  assert.equal(dateHeureParisVersUtc(base, 6, NaN, 12, 0), null);
  assert.equal(dateHeureParisVersUtc(base, 6, 16, NaN, 0), null);
  assert.equal(dateHeureParisVersUtc(base, 6, 16, 12, NaN), null);
  assert.equal(dateHeureParisVersUtc(base, 6.5, 16, 12, 0), null);
});
