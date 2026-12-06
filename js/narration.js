// Narrated text for the Christmas opening. The screen shows these words and the recordings in
// narration/<key>.mp3 speak them (narrator: en-GB-RyanNeural). After changing any text here,
// regenerate the recordings: py -3.11 tools/make_narration.py
// `lead` is spoken but not shown (the screen shows it as a heading); `p` is shown and spoken.

export const NARR = {
  open1: { p: ['Loot Alley. Long past midnight.'] },
  open2: { p: ['Someone has left a chest in the shadows, with your name burned into the lid.'] },
  open3: { p: ['It carries the seal of the crown of Ilya. No Elite power will open it. Not a Phaser slipping through the wood. Not a Wielder borrowing every power in the street.'] },
  open4: { p: ['Only an Ordinary can. Someone who sees what others miss, and climbs where others fall.'] },
  trials: {
    lead: 'By order of the crown.',
    p: ['Three seals hold the lid shut. Three trials will break them: Loot Alley, Plummet Mount, and the maze in the Bowl.',
      'Paedyn survived the Purging Trials with nothing but her wits. So can you.'],
  },
  sightIntro: {
    lead: 'The first trial. Loot Alley.',
    p: ["From the time she was five, Paedyn's father taught her to notice everything: a tan line, a faded ring, sand on a boot. It's how an Ordinary passed for a Psychic right under the Enforcer's nose.",
      'A stranger lingers by the barrels. You have seconds before they notice you staring.'],
  },
  sightPass: {
    lead: 'Not a power in sight.',
    p: ['And still the crowd swears you read minds. Somewhere above them, a prince with stormy gray eyes reaches for your power and finds nothing at all.',
      "He's starting to wonder."],
  },
  sightFail: {
    lead: 'They felt you staring.',
    p: ['Even Paedyn had to talk her way out of a bad read. Another stranger is coming. Look closer this time.'],
  },
  mountIntro: {
    lead: 'The second trial. Plummet Mount.',
    p: ['One flag waits at the summit, and Blair Archer wants it every bit as badly as you do.',
      'Prove you know Ilya better than any Elite. Every right answer is a handhold. Every wrong one, you slip.'],
  },
  mountWin: {
    lead: 'The flag is yours.',
    p: ['Just like Paedyn on Plummet Mount. Somewhere below the summit, a certain Enforcer is trying very hard not to smile.',
      'The dimples give him away.'],
  },
  mountLose: {
    lead: 'Blair got there first.',
    p: ['Telekinesis is cheating, if you ask anyone from the Loot. Catch your breath and climb again.'],
  },
  mazeIntro: {
    lead: 'The final trial. The Bowl.',
    p: ['The crowd roars from the stands as the hedges shift and close behind you. Left, right, left again, until the walls finally open onto the heart of the maze.',
      "There's no prisoner waiting at the center this time. Only a lock of runes, and one last riddle."],
  },
  unlockNote: {
    lead: 'Three trials. Three seals.',
    p: ['No Elite power opened this chest. You did.',
      "Inside, on a bed of gold, a letter waits, in handwriting you know better than any prince's."],
  },
  unlockPlain: {
    lead: 'Three trials. Three seals.',
    p: ['No Elite power opened this chest. You did.', 'Inside, the chest is full of gold.'],
  },
};

// How the narrator should say a few names (Paedyn is said "PAY-din").
export const SAY_AS = { Paedyn: 'Payden' };
export const spoken = (key) => {
  const n = NARR[key];
  let t = [n.lead, ...n.p].filter(Boolean).join(' ');
  for (const [w, s] of Object.entries(SAY_AS)) t = t.split(w).join(s);
  return t;
};
