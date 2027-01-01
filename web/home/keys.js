// Typing: a tap on a field in the picture opens the car's own keyboard, and what is typed goes straight into that field.
// The car needs a text box of this page for that: an unseen one, whose changes are sent on. Plain script like player.js.
// The server says which field has the focus and where the others are ({t:'field'}).
(function () {
  'use strict';

  // KEYS-MATH-BEGIN (pure, tested by test/keys.test.js)
  // How far (px) the picture goes up so that the field stays in sight above the keyboard, which leaves `free` px.
  function shiftFor(field, top, height, free) {
    if (!field || typeof field.y !== 'number') return 0;
    const bottom = top + (field.y + Math.min(field.h, 0.15)) * height;
    if (bottom <= free * 0.6) return 0;
    return Math.round(Math.min(bottom - free * 0.4, Math.max(0, top + height - free)));
  }

  // Does a tap open the keyboard? before: the field that had the focus when the finger came down.
  function opens(field, before, tap) {
    if (!field || (field.kind !== 'text' && field.kind !== 'password')) return false;
    if (!before || before.kind !== field.kind || Math.abs(before.y - field.y) > 0.02 || Math.abs(before.x - field.x) > 0.02) return true;
    return tap.x >= field.x && tap.x <= field.x + field.w && tap.y >= field.y - 0.01 && tap.y <= field.y + field.h + 0.01;
  }

  function inSpot(spots, x, y) {
    return (spots || []).some(function (s) { return x >= s[0] && x <= s[0] + s[2] && y >= s[1] - 0.01 && y <= s[1] + s[3] + 0.01; });
  }

  // What turns the text `from` into `to` with the caret at the end: {del: letters to delete, add: text to type}.
  function change(from, to) {
    const a = Array.from(from);
    const b = Array.from(to);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return { del: a.length - i, add: b.slice(i).join('') };
  }
  // KEYS-MATH-END

  const TAP_MS = 3000;       // a field that gets the focus this long after a tap was meant by it
  const ANSWER_MS = 5000;    // the keyboard is open already and the box has this long to confirm the field
  const FREE = 0.6;          // the part of the window above the car's keyboard
  const el = document.getElementById('carText');
  const canvas = document.getElementById('screen');

  let api = null;
  let usable = null;         // () => connected and watching
  let isOpen = false;
  let sent = '';             // what of the text box was sent on
  let field = null;          // the focused field, null = none
  let spots = [];            // all fields in the picture: [x, y, w, h]
  let tap = null;            // the last tap on the picture: {t, x, y, before}
  let waiting = null;        // timer: opened, the box has not confirmed yet

  function send(m) { api.send(m); api.pictureSoon(); }
  function backspace() { send({ t: 'key', key: 'Backspace' }); }
  function empty() { el.value = sent = ''; }
  function stopWaiting() { if (waiting !== null) { clearTimeout(waiting); waiting = null; } }
  function wait() {
    stopWaiting();
    waiting = setTimeout(function () { waiting = null; if (!field) close(); }, ANSWER_MS);
  }

  // Runs inside the tap where it can: some browsers show their keyboard only then.
  function open() {
    if (isOpen) return;
    api.stopTouches();
    isOpen = true;
    el.hidden = false;
    el.type = field && field.kind === 'password' ? 'password' : 'text';
    empty();
    el.focus({ preventScroll: true });
    api.layout();
  }

  function close() {
    stopWaiting();
    tap = null;
    if (!isOpen) return;
    isOpen = false;
    el.blur();
    empty();
    el.hidden = true;
    api.layout();
  }

  function enter() {
    send({ t: 'key', key: 'Enter' });
    empty();
    if (field && field.search) close();
  }

  function onMessage(m) {
    if (m.t === 'typed') {
      if (!m.ok) api.note(m.reason === 'nofield' ? 'แตะช่องที่จะพิมพ์ก่อน' : 'พิมพ์ไม่สำเร็จ');
      return;
    }
    const old = field;
    field = m.kind === 'none' ? null : m;
    spots = m.spots || [];
    if (m.asked || field) stopWaiting();
    if (!isOpen) {
      if (tap && performance.now() - tap.t < TAP_MS && opens(field, tap.before, tap)) open();
      return;
    }
    if (!field && waiting === null) {
      close();
      if (m.asked) api.note('หน้านี้ไม่มีช่องให้พิมพ์');
      return;
    }
    if (field) { // the focus may have moved on, from a name to a password
      const type = field.kind === 'password' ? 'password' : 'text';
      if (el.type !== type) el.type = type;
      if (old && (old.kind !== field.kind || Math.abs(old.y - field.y) > 0.02)) empty();
    }
    api.layout();
  }

  function init(a, isUsable) {
    api = a;
    usable = isUsable;
    canvas.addEventListener('pointerdown', function (ev) {
      const r = canvas.getBoundingClientRect();
      tap = { t: performance.now(), x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height, before: field };
    });
    canvas.addEventListener('click', function () {
      if (isOpen || !usable() || !tap) return;
      if (tap.before && field && opens(field, tap.before, tap)) open();
      else if (inSpot(spots, tap.x, tap.y)) { open(); wait(); }
    });
    document.getElementById('typeBtn').addEventListener('click', function () {
      if (!usable()) return;
      if (isOpen) { close(); return; }
      open();
      wait();
      send({ t: 'focus' });
    });

    el.addEventListener('input', function () {
      const c = change(sent, el.value);
      sent = el.value;
      for (let i = 0; i < c.del; i++) backspace();
      if (c.add) send({ t: 'type', text: c.add });
    });
    el.addEventListener('keydown', function (ev) {
      ev.stopPropagation();
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter') { ev.preventDefault(); enter(); }
      else if (ev.key === 'Backspace' && !el.value) { ev.preventDefault(); backspace(); }
    });
    el.addEventListener('beforeinput', function (ev) { // keyboards that send no usable keydown
      if (ev.inputType === 'insertLineBreak') { ev.preventDefault(); enter(); }
      else if (ev.inputType === 'deleteContentBackward' && !el.value) { ev.preventDefault(); backspace(); }
    });
    // Put away by the car. While the car's keyboard itself has the window's focus, the text box stays the active element.
    el.addEventListener('blur', function () { if (isOpen && document.activeElement !== el) close(); });
  }

  window.CloudboxKeys = {
    init: init,
    onMessage: onMessage,
    close: function () { field = null; if (api) close(); },
    shift: function (top, height, vh) { return isOpen ? shiftFor(field, top, height, vh * FREE) : 0; }
  };
})();
