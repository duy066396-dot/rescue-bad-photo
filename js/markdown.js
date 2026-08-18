/* Mini markdown renderer — covers the constructs used in the reference docs:
   ATX headings, paragraphs, ordered/unordered lists, fenced code, inline code,
   bold, tables, blockquote, hr, links, escaped HTML. */

function mdInline(text) {
  let s = text;
  // escape HTML first
  s = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // links [t](u)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`);
  // inline code
  s = s.replace(/`([^`]+)`/g, (m, c) => `<code class="inline">${c}</code>`);
  // bold
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return s;
}

function mdTable(lines) {
  // lines: array of rows, first is header, second is separator
  const parseRow = (l) => l.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
  const head = parseRow(lines[0]).map(mdInline);
  const body = lines.slice(2).map((l) => parseRow(l).map(mdInline));
  let h = "<table><thead><tr>" + head.map((c) => `<th>${c}</th>`).join("") + "</tr></thead><tbody>";
  h += body.map((r) => "<tr>" + r.map((c) => `<td>${c}</td>`).join("") + "</tr>").join("");
  return h + "</tbody></table>";
}

function renderMarkdown(src) {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  let fence = null;
  let fenceBuf = [];

  const flushFence = () => {
    if (fenceBuf.length) {
      out.push(`<pre class="code">${fenceBuf.join("\n")}</pre>`);
      fenceBuf = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (fence) {
      if (/^```/.test(line.trim())) { flushFence(); fence = null; }
      else fenceBuf.push(line);
      i++;
      continue;
    }
    if (/^```/.test(line.trim())) {
      flushFence();
      fence = line.trim();
      i++;
      continue;
    }

    const t = line.trim();

    if (!t) { i++; continue; }

    // hr
    if (/^---+$|^\*\*\*+$/.test(t)) { out.push("<hr>"); i++; continue; }

    // ATX heading
    const h = /^(#{1,6})\s+(.*)$/.exec(t);
    if (h) {
      const lvl = h[1].length;
      out.push(`<h${lvl}>${mdInline(h[2])}</h${lvl}>`);
      i++;
      continue;
    }

    // fenced code (inline form)
    if (/^```/.test(t)) { fence = t; i++; continue; }

    // table — collect consecutive table lines
    if (t.startsWith("|")) {
      const tbl = [t];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith("|")) {
        tbl.push(lines[i + 1].trim());
        i++;
      }
      out.push(mdTable(tbl));
      i++;
      continue;
    }

    // unordered list
    if (/^[-*]\s+/.test(t)) {
      const items = [];
      while (i < lines.length) {
        const m = /^[-*]\s+(.*)$/.exec(lines[i].trim());
        if (!m) break;
        items.push(`<li>${mdInline(m[1])}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // ordered list
    if (/^\d+\.\s+/.test(t)) {
      const items = [];
      while (i < lines.length) {
        const m = /^\d+\.\s+(.*)$/.exec(lines[i].trim());
        if (!m) break;
        items.push(`<li>${mdInline(m[1])}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // blockquote
    if (t.startsWith(">")) {
      const q = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        q.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${mdInline(q.join(" "))}</blockquote>`);
      continue;
    }

    // paragraph
    const para = [t];
    while (i + 1 < lines.length) {
      const nxt = lines[i + 1].trim();
      if (!nxt || /^(#{1,6})\s|^```|^[-*]\s|^\d+\.\s|^\|/.test(nxt)) break;
      para.push(nxt);
      i++;
    }
    out.push(`<p>${mdInline(para.join(" "))}</p>`);
    i++;
  }
  flushFence();
  return out.join("\n");
}

if (typeof module !== "undefined") module.exports = { renderMarkdown, mdInline };
