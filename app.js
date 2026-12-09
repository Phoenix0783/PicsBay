require("dotenv").config();

const express = require("express");
const fs = require("fs/promises");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const DEFAULT_QUERY = "nature";
const RANDOM_QUERIES = [
  "wildlife", "ocean", "mountains", "flowers", "street photography",
  "architecture", "birds", "desert", "night sky", "forest", "city",
  "abstract art", "coastline", "wild horses", "autumn leaves", "waterfall"
];
const PAGE_SIZE = 24;
const CACHE_TTL = 24 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FUNCTION_IMAGE_BYTES = 4 * 1024 * 1024;
const imageCacheDirectory = path.join(__dirname, "public", "image-cache");
const searchCache = new Map();
const imageDownloadCache = new Map();
const photoCache = new Map();
let lastCacheCleanup = 0;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.static(path.join(__dirname, "public")));

app.get("/image-proxy", async (req, res) => {
  let imageUrl;
  try {
    imageUrl = new URL(String(req.query.url || ""));
  } catch {
    return res.status(400).end();
  }

  if (
    imageUrl.protocol !== "https:" ||
    imageUrl.hostname !== "pixabay.com" ||
    imageUrl.port ||
    imageUrl.username ||
    imageUrl.password ||
    !imageUrl.pathname.startsWith("/get/")
  ) {
    return res.status(400).end();
  }

  try {
    const response = await fetch(imageUrl, {
      signal: AbortSignal.timeout(15000),
      redirect: "error"
    });
    if (!response.ok) {
      console.error(`Pixabay image proxy returned ${response.status}`);
      return res.status(502).end();
    }

    const contentType = response.headers.get("content-type") || "";
    extensionForImage(contentType);
    const contentLength = Number(response.headers.get("content-length"));
    if (contentLength > MAX_FUNCTION_IMAGE_BYTES) {
      return res.status(413).end();
    }

    const image = Buffer.from(await response.arrayBuffer());
    if (!image.length || image.length > MAX_FUNCTION_IMAGE_BYTES) {
      return res.status(413).end();
    }

    res.set({
      "Content-Type": contentType.split(";")[0].trim().toLowerCase(),
      "Cache-Control": "public, max-age=86400",
      "Netlify-CDN-Cache-Control": "public, s-maxage=86400",
      "X-Content-Type-Options": "nosniff"
    });
    return res.send(image);
  } catch (error) {
    console.error("Unable to proxy Pixabay image:", error.message);
    return res.status(502).end();
  }
});

function normalizeQuery(value, fallback = DEFAULT_QUERY) {
  return String(value || "").trim().slice(0, 100) || fallback;
}

function getApiKey() {
  const key = process.env.PIXABAY_API_KEY;
  if (!key) {
    throw new Error("PIXABAY_API_KEY is not configured");
  }
  return key;
}

function mapPixabayPhoto(photo, thumbnailUrl, downloadUrl = thumbnailUrl) {
  return {
    id: String(photo.id),
    author: photo.user || "Pixabay contributor",
    description: photo.tags || "Free photo from Pixabay",
    url: thumbnailUrl,
    download_url: downloadUrl,
    sourceUrl: photo.pageURL || "https://pixabay.com/"
  };
}

function getRelatedSuggestions(query, images) {
  const normalizedQuery = query.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const queryTerms = new Set(normalizedQuery.split(" "));
  const suggestionCounts = new Map();

  for (const image of images) {
    const imageTags = new Set(
      image.description
        .split(",")
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean)
    );

    for (const tag of imageTags) {
      const normalizedTag = tag.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
      if (!normalizedTag || normalizedTag === normalizedQuery) {
        continue;
      }

      const matchingTerms = normalizedTag.split(" ").filter((term) => queryTerms.has(term)).length;
      const current = suggestionCounts.get(normalizedTag) || { count: 0, matchingTerms };
      current.count += 1;
      current.matchingTerms = Math.max(current.matchingTerms, matchingTerms);
      suggestionCounts.set(normalizedTag, current);
    }
  }

  return [...suggestionCounts.entries()]
    .sort((left, right) =>
      right[1].matchingTerms - left[1].matchingTerms ||
      right[1].count - left[1].count ||
      left[0].localeCompare(right[0])
    )
    .slice(0, 6)
    .map(([tag]) => tag.replace(/\b\w/g, (letter) => letter.toUpperCase()));
}

function shufflePhotos(photos) {
  const shuffled = [...photos];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

async function requestPixabay(params) {
  const url = new URL("https://pixabay.com/api/");
  url.search = new URLSearchParams({ ...params, key: getApiKey() }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });

  if (!response.ok) {
    const responseBody = await response.text();
    throw new Error(`Pixabay API returned ${response.status}: ${responseBody.slice(0, 200)}`);
  }

  return response.json();
}

function extensionForImage(contentType) {
  const extensions = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp"
  };
  const extension = extensions[contentType.split(";")[0].trim().toLowerCase()];
  if (!extension) {
    throw new Error("Pixabay returned an unsupported image format");
  }
  return extension;
}

async function cachePixabayImage(photo, quality = "thumbnail") {
  const id = String(photo.id);
  if (!/^\d+$/.test(id)) {
    throw new Error("Pixabay returned an invalid image ID");
  }

  const sourceUrl = quality === "high"
    ? (photo.largeImageURL || photo.webformatURL)
    : photo.webformatURL;
  const imageUrl = new URL(sourceUrl);
  if (imageUrl.protocol !== "https:" || imageUrl.hostname !== "pixabay.com") {
    throw new Error("Pixabay returned an invalid image URL");
  }

  if (process.env.PICSBAY_NETLIFY_FUNCTION === "true") {
    return `/image-proxy?url=${encodeURIComponent(imageUrl.href)}`;
  }

  const cacheKey = `${id}:${quality}`;
  const existingDownload = imageDownloadCache.get(cacheKey);
  if (existingDownload) {
    return existingDownload;
  }

  const download = (async () => {
    await fs.mkdir(imageCacheDirectory, { recursive: true });
    const existingFiles = await fs.readdir(imageCacheDirectory);
    const filePrefix = `${id}-${quality}.`;
    const existingName = existingFiles.find((name) => name.startsWith(filePrefix));

    if (existingName) {
      const cachedFile = path.join(imageCacheDirectory, existingName);
      const stats = await fs.stat(cachedFile);
      if (Date.now() - stats.mtimeMs < CACHE_TTL) {
        return `/image-cache/${encodeURIComponent(existingName)}`;
      }
      await fs.unlink(cachedFile);
    }

    const response = await fetch(imageUrl, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) {
      throw new Error(`Pixabay image download returned ${response.status}`);
    }

    const contentType = response.headers.get("content-type") || "";
    const extension = extensionForImage(contentType);
    const contentLength = Number(response.headers.get("content-length"));
    if (contentLength > MAX_IMAGE_BYTES) {
      throw new Error("Pixabay image exceeds the 10 MB cache limit");
    }

    const image = Buffer.from(await response.arrayBuffer());
    if (!image.length || image.length > MAX_IMAGE_BYTES) {
      throw new Error("Pixabay image has an invalid size");
    }

    const filename = `${id}-${quality}${extension}`;
    const filePath = path.join(imageCacheDirectory, filename);
    await fs.writeFile(filePath, image);
    return `/image-cache/${encodeURIComponent(filename)}`;
  })();

  imageDownloadCache.set(cacheKey, download);
  try {
    return await download;
  } catch (error) {
    imageDownloadCache.delete(cacheKey);
    throw error;
  }
}

async function pruneExpiredCaches() {
  const now = Date.now();
  if (now - lastCacheCleanup < 60 * 1000) {
    return;
  }

  if (process.env.PICSBAY_NETLIFY_FUNCTION !== "true") {
    await fs.mkdir(imageCacheDirectory, { recursive: true });
    const cachedFiles = await fs.readdir(imageCacheDirectory);
    await Promise.all(cachedFiles.map(async (filename) => {
      const filePath = path.join(imageCacheDirectory, filename);
      const stats = await fs.stat(filePath);
      if (now - stats.mtimeMs >= CACHE_TTL) {
        await fs.unlink(filePath);
      }
    }));
  }

  for (const [key, value] of searchCache) {
    if (value.expiresAt <= now) {
      searchCache.delete(key);
    }
  }
  for (const [id, value] of photoCache) {
    if (value.expiresAt <= now) {
      photoCache.delete(id);
    }
  }
  imageDownloadCache.clear();
  lastCacheCleanup = now;
}

async function fetchPixabayPhotos(query = DEFAULT_QUERY, page, perPage = PAGE_SIZE) {
  await pruneExpiredCaches();
  const normalizedQuery = normalizeQuery(query, "");
  const randomFeed = normalizedQuery.length === 0;
  const effectiveQuery = randomFeed
    ? RANDOM_QUERIES[Math.floor(Math.random() * RANDOM_QUERIES.length)]
    : normalizedQuery;
  const requestedPage = page == null ? 0 : Number(page);
  const safePage = Math.min(Math.max(requestedPage || 1, 1), 100);
  const safePerPage = Math.min(Math.max(Number(perPage) || PAGE_SIZE, 3), PAGE_SIZE);
  const cacheKey = `${effectiveQuery.toLowerCase()}:${safePage}:${safePerPage}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const params = {
    image_type: "photo",
    safesearch: "true",
    page: String(safePage),
    per_page: String(safePerPage)
  };
  params.q = effectiveQuery;
  const data = await requestPixabay(params);
  const hits = Array.isArray(data.hits) ? data.hits : [];
  const orderedHits = randomFeed ? shufflePhotos(hits) : hits;
  const imageResults = await Promise.allSettled(orderedHits.map(async (photo) => {
    const thumbnailUrl = await cachePixabayImage(photo);
    return mapPixabayPhoto(photo, thumbnailUrl);
  }));
  const images = imageResults
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
  const failedImageCount = imageResults.length - images.length;
  if (failedImageCount) {
    console.warn(`Skipped ${failedImageCount} Pixabay image download(s) for "${effectiveQuery}".`);
  }
  if (hits.length && !images.length) {
    throw new Error("Unable to cache any photos from Pixabay");
  }
  const result = {
    query: effectiveQuery,
    page: safePage,
    total: Number(data.totalHits) || 0,
    images
  };

  searchCache.set(cacheKey, { result, expiresAt: Date.now() + CACHE_TTL - 60 * 1000 });
  return result;
}

async function fetchPixabayPhoto(id) {
  await pruneExpiredCaches();
  if (!/^\d+$/.test(String(id))) {
    return null;
  }

  const cached = photoCache.get(String(id));
  if (cached && cached.expiresAt > Date.now()) {
    return cached.photo;
  }

  const data = await requestPixabay({
    id: String(id),
    image_type: "photo",
    safesearch: "true"
  });
  const photo = Array.isArray(data.hits) ? data.hits.find((hit) => String(hit.id) === String(id)) : null;
  if (!photo) {
    return null;
  }

  let detailImageUrl;
  try {
    detailImageUrl = await cachePixabayImage(photo, "high");
  } catch (error) {
    if (error.message !== "Pixabay image download returned 429") {
      throw error;
    }

    console.warn(`Pixabay rate-limited the high-resolution photo ${id}; falling back to its thumbnail.`);
    detailImageUrl = await cachePixabayImage(photo, "thumbnail");
  }

  const result = mapPixabayPhoto(photo, detailImageUrl, detailImageUrl);
  photoCache.set(String(id), { photo: result, expiresAt: Date.now() + CACHE_TTL - 60 * 1000 });
  return result;
}

function apiErrorStatus(error) {
  return error.message === "PIXABAY_API_KEY is not configured" ? 503 : 502;
}

async function renderGalleryPage(res, viewName, pageData = {}) {
  const query = normalizeQuery(pageData.query, "");
  try {
    const result = await fetchPixabayPhotos(query, pageData.page, pageData.limit);
    res.render(viewName, {
      ...pageData,
      ...result,
      query,
      feedQuery: result.query,
      images: result.images,
      suggestions: viewName === "search-result" ? getRelatedSuggestions(query, result.images) : []
    });
  } catch (error) {
    console.error("Unable to load the Pixabay gallery:", error.message);
    res.status(apiErrorStatus(error)).render(viewName, {
      ...pageData,
      query,
      feedQuery: query,
      images: [],
      suggestions: [],
      apiError: true,
      apiErrorMessage: error.message === "PIXABAY_API_KEY is not configured"
        ? "Add a Pixabay API key as PIXABAY_API_KEY to your environment to enable photo search."
        : "The PicsBay photo service is temporarily unavailable. Please try again shortly."
    });
  }
}

app.get("/api/gallery", async (req, res) => {
  try {
    const query = normalizeQuery(req.query.q, "");
    const result = await fetchPixabayPhotos(query, req.query.page, req.query.per_page);
    res.json(result);
  } catch (error) {
    console.error("Unable to load Pixabay gallery API:", error.message);
    res.status(apiErrorStatus(error)).json({
      error: error.message === "PIXABAY_API_KEY is not configured"
        ? "Set PIXABAY_API_KEY in the app environment to enable search."
        : "Unable to load photos from Pixabay right now."
    });
  }
});

app.get("/", async (req, res) => {
  await renderGalleryPage(res, "index", { title: "PicsBay | Discover photos", query: "" });
});

app.get("/search", async (req, res) => {
  const query = normalizeQuery(req.query.q, "");
  await renderGalleryPage(res, "search-result", {
    title: query ? `Search results for ${query}` : "Discover photos",
    query,
    pageTitle: query ? `Photos for “${query}”` : "Discover photos"
  });
});

app.get("/category", async (req, res) => {
  const query = normalizeQuery(req.query.q || "wildlife");
  await renderGalleryPage(res, "category", {
    title: `${query} photos`,
    query,
    category: query
  });
});

app.get("/Category", (req, res) => {
  res.redirect(301, `/category?q=${encodeURIComponent(normalizeQuery(req.query.q || "wildlife"))}`);
});

app.get("/categories", async (req, res) => {
  await renderGalleryPage(res, "category_wise", {
    title: "Browse collections",
    query: normalizeQuery(req.query.q, "")
  });
});

app.get("/Category_wise", (req, res) => {
  res.redirect(301, "/categories");
});

app.get("/photo/:id", async (req, res) => {
  try {
    const photo = await fetchPixabayPhoto(req.params.id);
    if (!photo) {
      return res.status(404).render("photo", {
        title: "Photo not found",
        photo: null,
        apiError: false,
        apiErrorMessage: "",
        query: normalizeQuery(req.query.q)
      });
    }
    return res.render("photo", {
      title: `Photo by ${photo.author}`,
      photo,
      query: normalizeQuery(req.query.q)
    });
  } catch (error) {
    console.error("Unable to load Pixabay photo:", error.message);
    return res.status(apiErrorStatus(error)).render("photo", {
      title: "Photo unavailable",
      photo: null,
      apiError: true,
      apiErrorMessage: error.message === "PIXABAY_API_KEY is not configured"
        ? "Set PIXABAY_API_KEY in the app environment to enable photo search."
        : "Please try again shortly.",
      query: normalizeQuery(req.query.q)
    });
  }
});

app.get("/Search-result", (req, res) => {
  res.redirect(301, `/search?q=${encodeURIComponent(normalizeQuery(req.query.q, ""))}`);
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`PicsBay started on port ${PORT}`);
  });
}

module.exports = app;
