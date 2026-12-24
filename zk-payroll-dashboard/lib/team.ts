import { parseAmount, readCode, type Token } from "./payroll";
import type { FundingForm } from "./journal";

type Person = FundingForm["people"][number];

export async function validatePerson(person: Person, token: Token) {
  if (!person.name.trim() || person.name.length > 80)
    throw Error("Enter a name of 1–80 characters.");
  parseAmount(person.salary, token);
  await readCode(person.code.trim());
}

// One person per line. Accept spreadsheet tabs and CSV with escaped quotes.
function columns(line: string) {
  const separator = line.includes("\t") ? "\t" : ",";
  const fields: string[] = [];
  let rest = line;
  while (fields.length < 3) {
    let value;
    if (rest.startsWith('"')) {
      const quoted = /^"((?:[^"]|"")*)"/.exec(rest);
      if (!quoted) throw Error("Close the quoted field on this line.");
      value = quoted[1].replaceAll('""', '"');
      rest = rest.slice(quoted[0].length).replace(/^ +/, "");
    } else {
      const end = rest.indexOf(separator);
      value = end < 0 ? rest : rest.slice(0, end);
      if (value.includes('"')) throw Error("Check the quotation marks.");
      rest = rest.slice(value.length);
    }
    fields.push(value.trim());
    if (!rest && fields.length === 3) return fields;
    if (!rest.startsWith(separator)) break;
    rest = rest.slice(1);
  }
  throw Error("Use three columns in order — name, pay code, salary.");
}

export async function readTeam(text: string, token: Token, capacity: number) {
  if (text.length > 32768)
    throw Error("Paste a smaller team. Each run supports up to 32 people.");
  const rows = text
    .split(/\r\n?|\n/)
    .map((line, i) => ({ line, number: i + 1 }))
    .filter((row) => row.line.trim());
  if (
    rows.length &&
    /^name[\t,]\s*pay ?code[\t,]\s*salary$/i.test(rows[0].line.trim())
  )
    rows.shift();
  if (!rows.length) throw Error("Paste at least one person.");
  if (rows.length > capacity)
    throw Error(
      "Row " +
        rows[capacity].number +
        " exceeds the 32-person limit. Remove rows or start another run.",
    );
  return Promise.all(
    rows.map(async ({ line, number }) => {
      try {
        const [name, code, salary] = columns(line);
        const person = { name, code, salary };
        await validatePerson(person, token);
        return { number, person };
      } catch (error) {
        return {
          number,
          error: error instanceof Error ? error.message : "Check this row.",
        };
      }
    }),
  );
}
