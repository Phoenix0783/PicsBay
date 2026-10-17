# PicsBay

PicsBay is a responsive photo discovery and gallery app built with Node.js, Express, and EJS. It uses the Pixabay API to let visitors explore a randomized homepage, search for photos, browse topic collections, and open individual photos for high-quality downloads.

## Features

- Randomized photo gallery on the home page
- Pixabay photo search with related search suggestions based on photo tags
- Browse 24 topic categories and view matching images
- Responsive photo grids with varied layouts
- Photo detail pages with searchable tags, Pixabay attribution, and high-quality downloads
- Zoom and drag-to-pan controls on photo detail pages
- Light and dark themes, with the selected theme saved in the browser
- Load more photos without reloading the page
- Server-side caching for Pixabay responses and image files

## Requirements

- Node.js 18 or later
- npm
- A Pixabay API key

## Getting started

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create a local `.env` file from the example:

   ```sh
   cp .env.example .env
   ```

   On Windows PowerShell, use:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Edit `.env` and set your Pixabay API key:

   ```env
   PIXABAY_API_KEY=your_pixabay_api_key
   PORT=3000
   ```

   Get an API key from [Pixabay](https://pixabay.com/api/docs/). Keep the key private; `.env` is excluded from Git.

4. Start the server:

   ```sh
   node app.js
   ```

5. Open [http://localhost:3000](http://localhost:3000). If you configured a different `PORT`, use that port instead.

## Routes

| Route | Description |
| --- | --- |
| `/` | Randomized photo discovery page |
| `/search?q=dogs` | Search Pixabay photos |
| `/categories` | Browse the available collections |
| `/category?q=wildlife` | View photos for a category |
| `/photo/:id` | View photo details, tags, zoom controls, and download |
| `/api/gallery?q=dogs&page=1&per_page=24` | JSON photo results for gallery pagination |

Search terms are passed in the `q` query parameter. The gallery API supports `page` and `per_page` parameters; results are capped at 24 photos per request.

## Image caching

The server caches search results and downloaded image files for up to 24 hours in memory and under `public/image-cache/`. Expired image files are removed during later gallery requests. The cache directory is excluded from Git.

## Photo attribution

Photos are sourced from Pixabay. The app links to the corresponding Pixabay photo page and displays attribution on photo details and collection pages. Use Pixabay content in accordance with [Pixabay's license](https://pixabay.com/service/license-summary/).

## Project structure

```text
app.js                 Express app, Pixabay API integration, and routes
public/
  gallery.js           Gallery interactions, theme toggle, zoom, and pagination
  styles.css           Responsive styling and light/dark themes
views/                 EJS page templates and shared partials
.env.example           Environment variable template
```
