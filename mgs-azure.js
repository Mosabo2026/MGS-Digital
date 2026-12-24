'use strict';

globalThis.MgsAzure = (() => {
  const normalize = value => String(value ?? '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  function endpoint(host) {
    const url = new URL(host);
    if (url.protocol !== 'https:' || !/^[a-z0-9.-]+\.azurewebsites\.net$/i.test(url.hostname)
        || url.hostname.split('.').includes('scm') || url.port || url.username || url.password
        || url.search || url.hash || !['/', '/api/recognizeReceipt'].includes(url.pathname)) {
      throw Error('Bitte die HTTPS-Standarddomäne deiner Azure-Funktions-App eingeben.');
    }
    return new URL('/api/recognizeReceipt', url);
  }

  async function request(url, key, file, mode) {
    if (file && file.size > 10 * 1024 * 1024) throw Error('Bitte diese Datei für die Azure-Erkennung in Teile unter 10 MB aufteilen.');
    const target = new URL(url);
    if (mode) target.searchParams.set('mode', mode);
    const headers = { 'x-functions-key': key };
    if (file) headers['Content-Type'] = file.type || 'application/pdf';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 115_000);
    try {
      const response = await fetch(target, {
        method: file ? 'POST' : 'GET', headers, body: file,
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal
      });
      if (response.status === 401 || response.status === 403) throw Error('Azure verweigert den Zugriff. Bitte Funktionsschlüssel prüfen.');
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.bookingAnalysis !== 1) {
        throw Error(data.error || 'Diese Azure-Adresse liefert die aktualisierte MGS-Funktion noch nicht.');
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw Error('Zeitüberschreitung bei Azure. Bitte die Datei aufteilen oder erneut versuchen.');
      if (error instanceof TypeError) throw Error('Azure ist nicht erreichbar. Bitte die App-Domäne und die CORS-Einstellung prüfen.');
      throw error;
    } finally { clearTimeout(timer); }
  }

  function date(value) {
    const text = String(value || '').trim();
    const de = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    const iso = de ? de[3] + '-' + de[2].padStart(2, '0') + '-' + de[1].padStart(2, '0') : text;
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(iso)) return '';
    const time = Date.parse(iso + 'T12:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? iso : '';
  }

  function money(value) {
    const text = String(value ?? '').replace(/(?:EUR|€)/gi, '').replace(/[\s\u00a0]/g, '').replace(/−/g, '-');
    const match = text.match(/^([+-]?)(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})([+-]?)$/);
    if (!match || (match[1] && match[4])) return null;
    const cents = Number(match[2].replace(/\./g, '')) * 100 + Number(match[3]);
    if (!Number.isSafeInteger(cents)) return null;
    return { cents: (match[1] === '-' || match[4] === '-' ? -1 : 1) * cents, signed: Boolean(match[1] || match[4]) };
  }

  function bankRows(tables, pages) {
    const result = [];
    for (const table of tables ?? []) {
      const rows = new Map();
      for (const cell of table.cells ?? []) {
        if (!rows.has(cell.rowIndex)) rows.set(cell.rowIndex, []);
        rows.get(cell.rowIndex)[cell.columnIndex] = String(cell.content ?? '').trim();
      }
      let columns, previous;
      for (const [, values] of [...rows].sort(([a], [b]) => a - b)) {
        const headers = values.map(normalize);
        const booked = headers.findIndex(label => /^(?:buchung(?:stag|sdatum)?|buchungsdatum|datum)$/.test(label));
        const comment = headers.map((label, index) =>
          /^(?:buchungstext|buchungsdetails|erlauterung|verwendungszweck|empfanger|zahlungspartner|beschreibung)$/.test(label) ? index : -1
        ).filter(index => index >= 0);
        const debit = headers.findIndex(label => /^(?:soll|belastung|ausgaben?)(?: in eur| eur)?$/.test(label));
        const credit = headers.findIndex(label => /^(?:haben|gutschrift|einnahmen?)(?: in eur| eur)?$/.test(label));
        const amount = headers.findIndex(label => /^(?:betrag|umsatz)(?: in eur| eur)?$/.test(label));
        if (booked >= 0 && comment.length && ((debit >= 0 && credit >= 0) || amount >= 0)) {
          columns = { booked, comment, debit, credit, amount };
          previous = null;
          continue;
        }
        if (!columns || !values.some(Boolean)) continue;
        const lines = columns.comment.flatMap(index => (values[index] || '').split(/\r?\n/)).map(x => x.trim()).filter(Boolean);
        const bookingDate = date(values[columns.booked]);
        const out = money(values[columns.debit]), incoming = money(values[columns.credit]), signed = money(values[columns.amount]);
        const movement = columns.debit >= 0 && columns.credit >= 0
          ? (out?.cents && !incoming?.cents && (!values[columns.credit] || incoming) ? -Math.abs(out.cents)
            : incoming?.cents && !out?.cents && (!values[columns.debit] || out) ? Math.abs(incoming.cents) : 0)
          : signed?.signed ? signed.cents : 0;
        if (lines.some(line => /^(?:saldo|kontostand|anfangsbestand|endbestand|ubertrag)\b/.test(normalize(line)))) continue;
        if (!values[columns.booked] && !values[columns.amount] && !values[columns.credit] && !values[columns.debit] && previous && lines.length) {
          previous.lines.push(...lines);
          continue;
        }
        previous = { page: table.page, date: bookingDate, cents: movement, lines };
        result.push(previous);
      }
    }
    for (const page of pages ?? []) {
      if (!result.some(row => row.page === page.number)) {
        result.push({ page: page.number, date: '', cents: 0, lines: [] });
      }
    }
    return result.sort((a, b) => (a.page || 0) - (b.page || 0));
  }

  function cashReport(text) {
    const balances = { start: [], end: [] };
    const movements = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      const balance = line.match(/^(Anfangsbestand|Endbestand)\s*[:=]?\s*(.+)$/i);
      if (balance) {
        const value = money(balance[2]);
        if (value) balances[normalize(balance[1]) === 'anfangsbestand' ? 'start' : 'end'].push(value.cents);
        continue;
      }
      const movement = line.match(/^(Einnahme|Ausgabe|Trinkgeld Eingang|Trinkgeld Ausgang)(?:\s*[:–-]\s*|\s+)(.+?)\s+([+-]?[\d.]+,\d{2}(?:\s*€|\s*EUR)?)$/i);
      if (!movement || /\bsumme\b/i.test(movement[2])) continue;
      const value = money(movement[3]);
      const positive = /^(?:einnahme|trinkgeld eingang)$/i.test(movement[1]);
      if (!value?.cents || (value.signed && (value.cents > 0) !== positive)) continue;
      const comment = /^trinkgeld/i.test(movement[1]) ? movement[1] + ' ' + movement[2] : movement[2];
      movements.push({ comment, cents: (positive ? 1 : -1) * Math.abs(value.cents) });
    }
    if (balances.start.length !== 1 || balances.end.length !== 1 || !movements.length) return null;
    const difference = balances.end[0] - balances.start[0] - movements.reduce((sum, movement) => sum + movement.cents, 0);
    if (difference) movements.push({ comment: 'Kassenabgleich (ungeklärt)', cents: difference, difference: true });
    return movements;
  }

  return { endpoint, request, date, money, bankRows, cashReport };
})();
