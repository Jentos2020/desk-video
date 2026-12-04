/* Example scene: when things happen. Every event sits on a spoken word: T(p, "word", n) is the start of the n-th such word
   in paragraph p (paragraphs of script.txt counted from 0; case and punctuation are ignored). `build.py words` lists them.
   0 "This is Foldwell, laundry pickup straight from your phone."
   1 "Book a pickup in three taps. Bag, time, confirm. A driver is at your door in forty minutes. Your clothes come back
      by six, washed and folded. One full bag costs eighteen dollars."          ("pickup" is also in paragraph 0: other paragraph, n = 1)
   2 "No machines, no quarters, no lost socks. Last month, four hundred neighbors got their whole Sunday back."   ("no" three times)
   Events start 0.05-0.15 s before their word: an animation takes about half a second, so the word lands as it settles. */

Desk.scene(function (K, T, DUR) {
  const say = (p, list) => list.map(([w, n]) => T(p, w, n));          // voice times of several words, for K.words

  /* ---- 0 "This is Foldwell, laundry pickup straight from your phone." */
  K.curStart("#iApp", 4, 6);                                          // the cursor already rests on the app icon
  K.press("#iApp", 0.06);                                             // first frame changes at once: a click in the dock
  K.win("#wApp", "#iApp", 0.14, T(2, "No") - 0.12);
  K.look(0.6, "#logo", 1.55, { dx: 170, dy: 40 });                     // the window settles first (0.3-0.5 s), then the camera
  K.words("#tagline", say(0, [["laundry"], ["pickup"], ["straight"], ["from"], ["your"], ["phone."]]));

  /* ---- 1 "Book a pickup in three taps. Bag, time, confirm." */
  K.look(T(1, "Book") - 0.15, "#taps", 1.4, { dx: 40 });
  K.pop("#pTaps", T(1, "three") - 0.08, T(1, "driver") - 0.2);
  [["#tap1", "Bag,"], ["#tap2", "time,"], ["#tap3", "confirm."]].forEach(([sel, w]) => {
    K.clickOn(sel, T(1, w) - 0.04, 0.82, 0.5, 0.35);                    // the cursor clicks each tap on its word
    K.select(sel, T(1, w));
  });
  K.park(T(1, "confirm.") + 0.5);

  /* "A driver is at your door in forty minutes." a second window, from the Maps icon */
  K.win("#wDriver", "#iMaps", T(1, "driver") - 0.3, T(2, "No") - 0.12);
  K.look(T(1, "driver") + 0.2, "#wDriver", 1.55, { dy: 10 });
  K.tween("#van", "--p", T(1, "driver"), T(1, "minutes.") - T(1, "driver") + 0.4, 0, 1, "out3");
  K.count("#nEta", T(1, "forty") - 0.12, 0.45, 40);

  /* "Your clothes come back by six, washed and folded." */
  K.pop("#nBack", T(1, "clothes") - 0.2, T(2, "No") - 0.12);
  K.look(T(1, "clothes") - 0.05, "#nBack", 1.6, { dy: 10 });
  K.line("#l1", T(1, "six,") - 0.12);
  K.line("#l2", T(1, "washed") - 0.1);
  K.line("#l3", T(1, "folded.") - 0.1);
  K.tween("#l2 .box", "--ck", T(1, "washed"), 0.2, 0, 1, "out3");
  K.tween("#l3 .box", "--ck", T(1, "folded.") + 0.05, 0.2, 0, 1, "out3");
  K.tween("#l1 .box", "--ck", T(1, "folded.") + 0.25, 0.2, 0, 1, "out3");

  /* "One full bag costs eighteen dollars." the price pops over the desk, the camera comes to it */
  K.pop("#cPrice", T(1, "One") - 0.1, T(2, "No") - 0.15);
  K.camTo(T(1, "One") + 0.05, 960, 500, 1.45);
  K.count("#nPrice", T(1, "eighteen") - 0.1, 0.45, 18);

  /* ---- 2 "No machines, no quarters, no lost socks." windows go back to the dock, three badges on the three "no" */
  K.camTo(T(2, "No") - 0.2, 960, 300, 1.6);                           // close on the row of badges
  ["#no1", "#no2", "#no3"].forEach((sel, i) => K.pop(sel, T(2, "no", i + 1) - 0.05, T(2, "Last") - 0.15));

  /* "Last month, four hundred neighbors got their whole Sunday back." the result: the last frame lands on it */
  K.pop("#cEnd", T(2, "Last") - 0.05);
  K.count("#n400", T(2, "four") - 0.1, T(2, "neighbors") - T(2, "four") + 0.1, 400);
  K.look(T(2, "Last") - 0.12, "#cEnd", 1.3);
  K.words("#endLine", say(2, [["neighbors"], ["got"], ["their"], ["whole"], ["Sunday"], ["back."]]));
  K.tween("#n400", "--k", T(2, "Sunday") - 0.05, 0.4, 1.06, 1, "out3");
});
