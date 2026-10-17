document.addEventListener("DOMContentLoaded", () => {
  const themeToggle = document.querySelector(".theme-toggle");
  if (themeToggle) {
    const themeLabel = themeToggle.querySelector(".theme-toggle-label");
    const updateThemeToggle = () => {
      const isDark = document.documentElement.dataset.theme === "dark";
      themeToggle.setAttribute("aria-pressed", String(isDark));
      themeToggle.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} mode`);
      themeLabel.textContent = `${isDark ? "Light" : "Dark"} mode`;
    };

    themeToggle.addEventListener("click", () => {
      const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = nextTheme;
      updateThemeToggle();
      try {
        localStorage.setItem("picsbay-theme", nextTheme);
      } catch (error) {
        console.warn("Unable to save the appearance preference:", error);
      }
    });
    updateThemeToggle();
  }

  const galleryLayouts = ["compact", "standard", "tall", "wide", "feature"];
  const randomizeGalleryLayouts = (cards) => {
    cards.forEach((card) => {
      card.dataset.layout = galleryLayouts[Math.floor(Math.random() * galleryLayouts.length)];
    });
  };

  document.querySelectorAll(".gallery-grid").forEach((gallery) => {
    randomizeGalleryLayouts(gallery.querySelectorAll(".gallery-card"));
  });

  const photoViewer = document.querySelector(".photo-viewer");
  if (photoViewer) {
    const photo = photoViewer.querySelector(".photo-detail-image");
    const levelLabel = photoViewer.querySelector(".photo-zoom-level");
    const zoomOutButton = photoViewer.querySelector('[data-zoom="out"]');
    const zoomInButton = photoViewer.querySelector('[data-zoom="in"]');
    const resetButton = photoViewer.querySelector(".photo-zoom-reset");
    let zoom = 1;
    let offsetX = 0;
    let offsetY = 0;
    let activePointerId = null;
    let pointerStartX = 0;
    let pointerStartY = 0;
    let offsetStartX = 0;
    let offsetStartY = 0;

    const clampOffsets = () => {
      const maxX = (photo.clientWidth * (zoom - 1)) / 2;
      const maxY = (photo.clientHeight * (zoom - 1)) / 2;
      offsetX = Math.min(maxX, Math.max(-maxX, offsetX));
      offsetY = Math.min(maxY, Math.max(-maxY, offsetY));
    };

    const updateTransform = () => {
      photo.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${zoom})`;
    };

    const updateZoom = (nextZoom) => {
      zoom = Math.min(3, Math.max(1, nextZoom));
      if (zoom === 1) {
        offsetX = 0;
        offsetY = 0;
      } else {
        clampOffsets();
      }
      updateTransform();
      photoViewer.classList.toggle("is-zoomed", zoom > 1);
      levelLabel.textContent = `${Math.round(zoom * 100)}%`;
      zoomOutButton.disabled = zoom === 1;
      zoomInButton.disabled = zoom === 3;
      resetButton.disabled = zoom === 1;
    };

    photo.addEventListener("pointerdown", (event) => {
      if (zoom === 1 || event.button !== 0) return;
      event.preventDefault();
      activePointerId = event.pointerId;
      pointerStartX = event.clientX;
      pointerStartY = event.clientY;
      offsetStartX = offsetX;
      offsetStartY = offsetY;
      photo.classList.add("is-panning");
      photo.setPointerCapture(event.pointerId);
    });

    photo.addEventListener("pointermove", (event) => {
      if (event.pointerId !== activePointerId) return;
      offsetX = offsetStartX + event.clientX - pointerStartX;
      offsetY = offsetStartY + event.clientY - pointerStartY;
      clampOffsets();
      updateTransform();
    });

    const stopPanning = (event) => {
      if (event.pointerId !== activePointerId) return;
      activePointerId = null;
      photo.classList.remove("is-panning");
      if (photo.hasPointerCapture(event.pointerId)) {
        photo.releasePointerCapture(event.pointerId);
      }
    };

    photo.addEventListener("pointerup", stopPanning);
    photo.addEventListener("pointercancel", stopPanning);
    zoomOutButton.addEventListener("click", () => updateZoom(zoom - 0.25));
    zoomInButton.addEventListener("click", () => updateZoom(zoom + 0.25));
    resetButton.addEventListener("click", () => updateZoom(1));
    photoViewer.addEventListener("wheel", (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      updateZoom(zoom + (event.deltaY < 0 ? 0.1 : -0.1));
    }, { passive: false });
    updateZoom(1);
  }

  const grid = document.querySelector(".gallery-grid[data-query]");
  const button = document.querySelector(".load-more-button");
  const status = document.querySelector(".load-more-status");

  if (!grid || !button) {
    return;
  }

  button.addEventListener("click", async () => {
    const nextPage = Number(grid.dataset.page) + 1;
    const query = grid.dataset.query || "";

    button.disabled = true;
    button.textContent = "Loading photos...";
    status.textContent = "";

    try {
      const params = new URLSearchParams({ q: query, page: String(nextPage), per_page: "24" });
      const response = await fetch(`/api/gallery?${params}`);
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Unable to load more photos.");
      }

      const fragment = document.createDocumentFragment();
      result.images.forEach((photo) => {
        const link = document.createElement("a");
        link.className = "gallery-card";
        link.dataset.layout = galleryLayouts[Math.floor(Math.random() * galleryLayouts.length)];
        link.href = `/photo/${encodeURIComponent(photo.id)}?q=${encodeURIComponent(query)}`;
        link.setAttribute("aria-label", `View photo by ${photo.author || "Pixabay contributor"}`);

        const image = document.createElement("img");
        image.src = photo.url || photo.download_url;
        image.alt = `Photo by ${photo.author || "Pixabay contributor"}`;
        image.loading = "lazy";
        link.append(image);

        if (!grid.closest(".image-only")) {
          const meta = document.createElement("div");
          meta.className = "meta";
          const title = document.createElement("strong");
          title.textContent = photo.author || "Pixabay contributor";
          const titleWrap = document.createElement("div");
          titleWrap.append(title);
          const arrow = document.createElement("span");
          arrow.className = "save";
          arrow.setAttribute("aria-hidden", "true");
          arrow.textContent = "↗";
          meta.append(titleWrap, arrow);
          link.append(meta);
        }

        fragment.append(link);
      });
      grid.append(fragment);

      grid.dataset.page = String(result.page);
      grid.dataset.total = String(result.total);
      const loadedCount = grid.querySelectorAll(".gallery-card").length;
      const hasMore = loadedCount < result.total && result.images.length > 0;
      button.hidden = !hasMore;
      button.disabled = false;
      button.innerHTML = 'Load more photos <span aria-hidden="true">↓</span>';

      if (!hasMore) {
        status.textContent = "You’ve reached the end of these results.";
      }
    } catch (error) {
      button.disabled = false;
      button.innerHTML = 'Try loading more <span aria-hidden="true">↻</span>';
      status.textContent = error.message;
    }
  });
});
