# AmethIntel Data Analysis Tool (v1.0)

Browser-only clinical-trials CSV analysis tool. No backend, no database, no server required.

All processing (parse → transform → chart → export) happens locally in the user’s browser. Uploaded CSVs are never sent to a remote server.

## How to run locally

1. Open `index.html` in a modern browser (Chrome, Edge, Firefox, Safari).
2. Click **Browse** and select a `.csv` file.
3. Choose graph type and trial-type filter.
4. Click **Analyze**.
5. Optionally click **Export Cleaned CSV**.

## Deploy on Render (Static Site)

1. Push this folder to a GitHub repository (files at the **root** of the repo, or set Root Directory accordingly).
2. In Render: **New → Static Site**.
3. Connect the repo and use these settings:

| Setting            | Value                          |
|--------------------|--------------------------------|
| Name               | amethintel-data-analysis-tool  |
| Branch             | main (or your default)         |
| Root Directory     | (leave blank if files are at repo root) |
| Build Command      | (leave blank)                  |
| Publish Directory  | `.`                            |

4. Create the site. Render will give you a public URL.

No environment variables, build steps, or paid services are required.

## Required CSV columns

### Always required (exact names, case-sensitive)

| Column                 | Purpose              |
|------------------------|----------------------|
| `Contact Name`         | Contact information  |
| `Email`                | Email                |
| `Phone`                | Phone number         |
| `Detailed Description` | Study description    |

### For new / unprocessed CSVs

If the file does **not** already contain both `YEAR OF START` **and** `MOLECULE`, the tool treats it as new data and also requires:

| Column             | Purpose                                    |
|--------------------|--------------------------------------------|
| `Study Start Date` | Source date used to extract the start year |

The tool then inserts a new column `START YEAR` immediately after `Study Start Date` and extracts a 4-digit year from each cell.

Supported date examples: `2021-05-12`, `15/08/2022`, `05/12/2021`, `2023`, `12-Jan-21`, text containing a year, etc.

### For already-processed CSVs

If the file already has **both**:

- `YEAR OF START`
- `MOLECULE`

the tool skips year extraction and uses the existing columns.

### Columns used by charts / filters (not mandatory for upload)

| Column / pattern                         | Feature                        |
|------------------------------------------|--------------------------------|
| `START YEAR` or `YEAR OF START`          | Trials by Year chart           |
| Any column whose name contains `Phase`   | Trials by Phase chart          |
| Any column whose name contains `Intervention` | Drug / Diagnostics filter |
| `MOLECULE`                               | Extra matching for drug filter |

## Workflow

1. Select a CSV.
2. Click **Analyze**.
3. The tool validates required columns, optionally extracts `START YEAR`, applies the trial-type filter, shows a 50-row preview, and draws a bar chart.
4. A QC banner appears if any years could not be extracted.
5. **Export Cleaned CSV** downloads the full transformed dataset (including the new `START YEAR` column when applicable). Export works even when a filter returns zero rows.

## Notes

- Charts are drawn with the Canvas API (no external charting libraries or CDNs).
- Trial-type filters use simple keyword matching on Intervention / MOLECULE text; they are heuristics, not a formal clinical classification.
- Rows with missing phase or year values are skipped for the corresponding chart.
- Privacy: all work stays in the browser; nothing is uploaded to Render or any other server.
