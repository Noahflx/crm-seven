import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, previewImport, toCsv } from "../lib/csv";
import { prettyPhone, toE164 } from "../lib/phone";

test("parseCsv: quotes, escaped quotes, newlines in fields, BOM, CRLF and tabs", () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n"line1\nline2",z\r\n'), [["a", "b"], ["x, y", 'say "hi"'], ["line1\nline2", "z"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a,b\n\n1,2"), [["a", "b"], ["1", "2"]], "blank lines skipped");
});

test("toCsv round-trips through parseCsv", () => {
  const rows = [["Bear Wire", 'He said "call me"', "a,b"], ["x", "", "line\nbreak"]];
  assert.deepEqual(parseCsv(toCsv(["h1", "h2", "h3"], rows)), [["h1", "h2", "h3"], ...rows]);
});

test("phones: E.164 for US numbers, rejects junk, keeps the main line when there's an extension", () => {
  assert.equal(toE164("(510) 555-0142"), "+15105550142");
  assert.equal(toE164("+1 510.555.0142"), "+15105550142");
  assert.equal(toE164("15105550142"), "+15105550142");
  assert.equal(toE164("510-555-0142 ext. 4"), "+15105550142");
  assert.equal(toE164("510-555-0142 x12"), "+15105550142");
  assert.equal(toE164("555-0142"), "");
  assert.equal(toE164("(110) 555-0142"), "");
  assert.equal(toE164(""), "");
  assert.equal(prettyPhone("+15105550142"), "(510) 555-0142");
});

test("owner-leads CSV maps by header name; extra columns are kept; duplicates and no-phone rows skipped", () => {
  const csv = [
    "company,owner,industry,county,phone,google_reviews,google_rating,ad_last_shown,owner_route_status,cell_status,website,google_maps,owner_source,paid_source",
    'Sample Spark Electric,Jordan Sample,Electrical Contractors,Alameda,(510) 555-0142,12,5,"Nov 01, 2026",Owner answers calls,Wireless,https://example.com/,https://www.google.com/maps/place/?q=place_id:abc,https://example.com/,https://adstransparency.google.com/x',
    "Dup Co,Someone,HVAC,Alameda,510-555-0142,3,4.1,,,,,,,",
    "No Phone LLC,Nobody,Plumbing,Marin,,9,4.8,,,,,,,",
    "Existing Co,Old,Roofing,Contra Costa,925 555 0123,40,4.9,,,,,,,",
  ].join("\n");
  const p = previewImport(csv, "owner.csv", new Set(["+19255550123"]), 1000);
  assert.equal(p.rows, 4);
  assert.equal(p.leads.length, 1);
  assert.equal(p.duplicates, 2);
  assert.equal(p.noPhone, 1);
  const l = p.leads[0];
  assert.equal(l.business, "Sample Spark Electric");
  assert.equal(l.owner, "Jordan Sample");
  assert.equal(l.e164, "+15105550142");
  assert.equal(l.industry, "Electrical Contractors");
  assert.equal(l.area, "Alameda");
  assert.equal(l.reviews, "12");
  assert.equal(l.rating, "5");
  assert.equal(l.website, "https://example.com/");
  assert.ok(l.maps.startsWith("https://www.google.com/maps"));
  assert.equal(l.extra.owner_route_status, "Owner answers calls");
  assert.equal(l.extra.ad_last_shown, "Nov 01, 2026");
  assert.equal(l.status, "queued");
  assert.equal(l.queueAt, 1000);
});

test("first/last name columns become the owner; a city column wins over county for area", () => {
  const p = previewImport("Business Name,First Name,Last Name,City,County,Mobile\nAcme Doors,Ana,Ruiz,Springfield,Alameda,4155550199\n", "x.csv", new Set());
  assert.equal(p.leads[0].owner, "Ana Ruiz");
  assert.equal(p.leads[0].area, "Springfield");
  assert.equal(p.leads[0].e164, "+14155550199");
  assert.equal(p.leads[0].extra.County, "Alameda");
});
