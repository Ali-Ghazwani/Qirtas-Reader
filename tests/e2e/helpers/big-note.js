// A deterministic mixed Arabic/English note of about `chars` characters, with what a large
// real note holds: headings, footnotes, lists, tables, callouts and code. Each section is about
// 700 characters, so 2.5 MB has about 3,500 headings and footnotes.
function section(i) {
  return [
    `## القسم ${i} — Section ${i}`,
    '',
    `هذه فقرة عربية رقم ${i} تحتوي على **نص عريض** و*مائل* ورابط [المرجع](#ref-${i}) وكلمة English inside.`,
    `An English paragraph ${i} with \`inline code\`, a footnote[^n${i}] and some more words to read through.`,
    '',
    `- عنصر أول ${i}`,
    `- second item ${i}`,
    `  - nested ${i}`,
    '',
    '| الاسم | Value | ملاحظة |',
    '|---|---|---|',
    `| صف ${i} | ${i * 3} | note |`,
    `| row ${i} | ${i * 7} | ملاحظة |`,
    '',
    '> [!NOTE]',
    `> تنبيه رقم ${i} with mixed text.`,
    '',
    '```js',
    `const value${i} = ${i} * 2; // comment`,
    `function f${i}(x) { return x + ${i}; }`,
    '```',
    '',
    `[^n${i}]: حاشية ${i}.`,
    '',
  ].join('\n');
}

function bigNote(chars = 2_500_000) {
  const parts = ['# ملاحظة كبيرة — Big note', ''];
  let size = 0;
  let sections = 0;
  for (let i = 0; size < chars; i += 1) {
    const s = section(i);
    parts.push(s);
    size += s.length + 1;
    sections += 1;
  }
  return { md: parts.join('\n'), sections };
}

module.exports = { bigNote };
