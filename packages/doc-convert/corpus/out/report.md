# DOCX import corpus - results

Corpus: `out/docx-import-corpus.docx` (50 tests, 166 sentinels that must survive, 11 strings that must not appear).
Pipeline under test: `docxToMarkup` (mammoth -> HTML -> markup). The PDF print stage is not covered.

Severity: **Critical** = text or a value lost / altered / revealed; **Major** = numbering, links, notes, pagination, structure; **Minor** = formatting only.

## Summary

| Content | Tests |
|---|---|
| ALTERED | 1 |
| LOSS | 5 |
| OK | 43 |
| REVEALED | 1 |

| Structure | Tests |
|---|---|
| DEGRADED | 3 |
| LOST | 5 |
| OK | 16 |
| — | 26 |

| Formatting | Tests |
|---|---|
| DEGRADED | 2 |
| LOST | 6 |
| OK | 3 |
| — | 39 |

| Severity | Tests |
|---|---|
| Critical | 7 |
| Major | 8 |
| Minor | 7 |
| — | 28 |

## Per test

| Test | Construct | Content | Structure | Formatting | Severity | Failed checks |
|---|---|---|---|---|---|---|
| DOCX-01 | Plain paragraph | OK | — | — | — |  |
| DOCX-02 | Unicode: accents, typographic punctuation, NBSP, CJK, emoji | OK | — | — | — |  |
| DOCX-03 | Built-in headings 1 to 6 | OK | OK | — | — |  |
| DOCX-04 | Custom heading style (outline level) and Title style | OK | LOST | — | Major | custom style with outline level 1 imported as heading; Title style imported as heading |
| DOCX-05 | Bold, italic, underline, strikethrough | OK | — | DEGRADED | Minor | underline; double strikethrough |
| DOCX-06 | Superscript and subscript | OK | — | — | — |  |
| DOCX-07 | Font colour, highlight, size, family, run shading | OK | — | LOST | Minor | font colour; highlight; font size; font family; run shading |
| DOCX-08 | All caps and small caps | OK | — | LOST | Minor | all-caps text reads in capitals as in Word |
| DOCX-09 | Paragraph alignment | OK | — | LOST | Minor | centre alignment; right alignment; justified alignment |
| DOCX-10 | Indentation and spacing | OK | — | LOST | Minor | paragraph indent; paragraph spacing |
| DOCX-11 | Tabs and repeated spaces | OK | — | OK | — |  |
| DOCX-12 | Line break, non-breaking hyphen, soft hyphen | OK | — | OK | — |  |
| DOCX-13 | Page break, page-break-before, section break with landscape section | OK | LOST | LOST | Major | explicit page breaks kept; landscape section kept |
| DOCX-14 | Bullet list | OK | OK | — | — |  |
| DOCX-15 | Nested bullet list, three levels | OK | OK | — | — |  |
| DOCX-16 | Numbered list (1. 2. 3.) | OK | OK | — | — |  |
| DOCX-17 | Numbered lists with a) / I. / §1 formats | OK | LOST | — | Major | lower-letter numbering kept; upper-roman numbering kept; "§1" number text kept |
| DOCX-18 | Multilevel legal numbering (1. / 1.1. / 1.1.1.) | OK | DEGRADED | — | Major | composite numbers (1.1.1.) kept |
| DOCX-19 | Numbered list starting at 5 | OK | LOST | — | Major | list starts at 5 |
| DOCX-20 | Auto-numbered headings ("Article 1", "Article 2") | OK | DEGRADED | — | Major | heading numbers ("Article 1", "Article 2") kept |
| DOCX-21 | Table 3x3 with header row | OK | OK | OK | — |  |
| DOCX-22 | Table with horizontally merged cells | OK | OK | — | — |  |
| DOCX-23 | Table with vertically merged cells | OK | OK | — | — |  |
| DOCX-24 | Nested table | OK | OK | — | — |  |
| DOCX-25 | Table cell shading and column widths | OK | — | DEGRADED | Minor | column widths |
| DOCX-26 | Table cell with several paragraphs and a list | OK | OK | — | — |  |
| DOCX-27 | External hyperlink | OK | OK | — | — |  |
| DOCX-28 | Bookmark and internal link | OK | DEGRADED | — | Major | bookmark (link target) kept |
| DOCX-29 | Hyperlink stored as a field | OK | OK | — | — |  |
| DOCX-30 | Fields with cached results (cross-reference, date, document property, author) | LOSS | — | — | Critical | ZQ30D present (missing) |
| DOCX-31 | Table of contents | OK | OK | — | — |  |
| DOCX-32 | Caption with sequence number (SEQ) | ALTERED | — | — | Critical | caption number kept ("Figure 1") |
| DOCX-33 | Footnote | OK | OK | — | — |  |
| DOCX-34 | Endnote | OK | OK | — | — |  |
| DOCX-35 | Comment | OK | LOST | — | Major | comment body kept (ZQ35B) |
| DOCX-36 | Tracked change: insertion | OK | — | — | — |  |
| DOCX-37 | Tracked change: deletion | OK | — | — | — |  |
| DOCX-38 | Tracked change: move | OK | — | — | — |  |
| DOCX-39 | Hidden text | REVEALED | — | — | Critical | "ZQ39B" absent (hidden text revealed) |
| DOCX-40 | Page header and footer | LOSS | — | — | Critical | ZQ40A present (missing); ZQ40B present (missing) |
| DOCX-41 | Text box | OK | — | — | — |  |
| DOCX-42 | Inline image with alt text | OK | OK | — | — |  |
| DOCX-43 | Floating (anchored) image | OK | OK | — | — |  |
| DOCX-44 | Content controls: text, drop-down, date, block | OK | — | — | — |  |
| DOCX-45 | Checkbox content controls | OK | — | — | — |  |
| DOCX-46 | Legacy form fields: text, checkbox, drop-down | LOSS | — | — | Critical | ZQ46C present (missing) |
| DOCX-47 | Symbol characters (w:sym, Wingdings / Symbol fonts) | OK | — | — | — |  |
| DOCX-48 | Right-to-left text (Hebrew, Arabic) | OK | — | LOST | Minor | right-to-left direction kept |
| DOCX-49 | Equation (Office Math) | LOSS | — | — | Critical | ZQ49B present (missing); ZQ49C present (missing); ZQ49D present (missing) |
| DOCX-50 | Runs split by proofing marks, bookmarks, smart tags, custom XML | LOSS | — | — | Critical | ZQ50E present (missing) |

## DOCX export round trip

Checks that pass after the import but fail after `markupToDocx` + a second import. A failure here is lost either by the export or because the export writes it in a form the import does not read.

| Test | Severity | Check |
|---|---|---|
| DOCX-06 | Critical | superscript kept (m2 must not read as plain "m2") |
| DOCX-06 | Critical | subscript kept |
| DOCX-21 | Minor | header row marked as header |
| DOCX-42 | Major | alt text kept (ZQ42A) |
| DOCX-43 | Major | alt text kept (ZQ43A) |

## mammoth messages

- An unrecognised element was ignored: w:fldSimple
- An unrecognised element was ignored: {http://schemas.openxmlformats.org/officeDocument/2006/math}oMath
- An unrecognised element was ignored: w:bdo
- Unrecognised paragraph style: 'Title' (Style ID: Title)
- Unrecognised paragraph style: 'Titre personnalise' (Style ID: TxCustomTitle)
- Unrecognised paragraph style: 'toc 1' (Style ID: TOC1)
- Unrecognised paragraph style: 'caption' (Style ID: Caption)
