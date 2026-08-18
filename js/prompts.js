/* ============================================================
   拯救废片 · AI 提示词构建器
   ------------------------------------------------------------
   严格按仓库模板生成 AI natural / AI beauty 提示词：
   - photo-rescue-guide.md 「Prompt template」
   - photo-rescue-guide.md 「AI beauty prompt baseline」
   - 各题材专属提示词模式（风景 / 人像 / 展品 / 建筑）
   提示词为交付物的一部分，必须随结果输出。
   ============================================================ */

const PromptBuilder = (() => {
  "use strict";

  const PER_TYPE = {
    portrait: {
      label: "portrait",
      hard: "the person's exact identity, facial structure, expression, age, skin texture, hair, clothing, pose, and background context",
      soft: "natural flattering light, color balance, eye clarity, skin tone, mild blemish retouching, subject separation, and a realistic longer-focal-length feel with clean background blur",
      crop: "a stronger portrait crop that leaves space toward the gaze direction and keeps eyes near the upper third",
      negatives: "no face reshaping, no plastic skin, no changed anatomy, no changed clothing, no smeared hair or blurred fingers"
    },
    landscape: {
      label: "landscape / travel scene",
      hard: "the viewpoint, main landforms, skyline, waterline, buildings, roads, people, and scene geometry",
      soft: "dramatic natural light, atmospheric depth, sky detail, color harmony, luminous highlights with deep but detailed shadows, and professional composition",
      crop: "a panoramic or vertical grand crop that strengthens scale, foreground depth, and leading lines",
      negatives: "no fake HDR, no warped structures, no invented landmarks, no pasted-looking clouds, no halos along mountain and tree edges"
    },
    architecture: {
      label: "architecture / interior",
      hard: "the building identity, facade rhythm, rooflines, columns, windows, signage, materials, and straight geometry",
      soft: "clean verticals, tactile material texture, premium shadow rhythm, reduced clutter, and orderly composition",
      crop: "a geometry-led crop that aligns the building to the frame and removes edge clutter",
      negatives: "no bent walls, no duplicated windows, no invented structural details, no over-HDR surfaces, no altered signage"
    },
    museum: {
      label: "museum gallery exhibit",
      hard: "the exact artifact, material, patina, damage, inscriptions, important labels, frame, display case, mount, and proportions",
      soft: "dignified museum light, reduced glare and noise, correct white balance, improved readability and texture, and realistic exhibit-focused background blur",
      crop: "an intentional museum-catalogue crop: remove excess wall/floor/clutter, make the exhibit more prominent, and keep necessary label or display context",
      negatives: "no invented missing details, no inaccurate recoloring, no rewritten text, no making the artifact look new, no halo blur around object edges"
    },
    product: {
      label: "product / food",
      hard: "the product design, accurate geometry, labels, brand details, packaging, and surface texture",
      soft: "appetizing or premium highlights, clean surface texture, controlled reflections, vibrant but honest color, and a platform-ready crop",
      crop: "a clean, centered commercial crop that keeps product boundaries intact",
      negatives: "no altered product design, no rewritten labels, no warped geometry, no fake gloss"
    },
    document: {
      label: "document / artwork reproduction",
      hard: "all text, layout, artwork content, edges, and faithful colors",
      soft: "perspective correction, clean edges, legibility, contrast, and neutral white balance",
      crop: "full-edge preservation with perspective straightening only",
      negatives: "no rewritten text, no altered artwork content, no cropped edges, no color shifts that misrepresent the original"
    },
    oldphoto: {
      label: "black-and-white / old / damaged photograph",
      hard: "the people, faces, clothing, original composition, period details, and all visible factual content",
      soft: "structure repair, dust/scratch cleanup, contrast recovery, tonal balancing, and restrained plausible colorization",
      crop: "preserve the full original frame unless a stronger crop is obvious",
      negatives: "no invented faces, no changed identity, no modern-looking cleanup that destroys original grain and age cues"
    },
    mixed: {
      label: "mixed scene",
      hard: "all important subjects, readable text, core scene layout, and recognizable content",
      soft: "balanced exposure, cleaner color, stronger light hierarchy, subject separation, and tasteful atmosphere",
      crop: "a calmer, more intentional frame that keeps all important content",
      negatives: "no fake HDR, no plastic skin, no warped geometry, no invented key facts, no over-filtered color"
    }
  };

  const AESTHETIC_EN = {
    grand_landscape: "grand cinematic landscape",
    romantic_portrait: "romantic editorial portrait",
    geometric_arch: "monumental geometric architectural",
    documentary: "faithful documentary",
    premium_commercial: "premium commercial",
    warm_filmic: "warm filmic",
    dramatic_cinematic: "dramatic cinematic",
    clean_natural: "clean natural",
    quiet_minimal: "quiet minimalist"
  };

  function build(typeKey, directionKey, variant) {
    const t = PER_TYPE[typeKey] || PER_TYPE.mixed;
    const aesthetic = AESTHETIC_EN[directionKey] || "clean natural";
    const hard = t.hard;
    const soft = t.soft;
    const crop = t.crop;
    const neg = t.negatives;

    if (variant === "natural") {
      // photo-rescue-guide.md Prompt template — 克制版
      return [
        `Enhance the uploaded photo as a ${t.label} with a ${aesthetic} photographic look.`,
        `Preserve ${hard}.`,
        `Improve gently: ${soft}, keeping the result plausible and faithful.`,
        `Use ${crop} if it strengthens the image without removing important content.`,
        `Keep it photorealistic and detailed.`,
        `Avoid ${neg}.`
      ].join(" ");
    }

    // photo-rescue-guide.md AI beauty prompt baseline — 高冲击版
    return [
      `Create a high-impact photographic beauty version of the uploaded photo. Make it feel stunning, grand, vibrant, luminous, and intentionally photographed, not merely cleaned.`,
      `Preserve the hard anchors: ${hard}.`,
      `Improve the soft anchors boldly: master-photographer-level composition and ${crop}, shaped light and shadow, subject separation, atmosphere, sky or background quality, lens feel, color harmony, depth, and premium print finish.`,
      `Treat the upload as the subject and reference, but do not preserve weak original lighting, dull color, accidental crop, clutter, or flat phone depth.`,
      `Keep it photorealistic; avoid fake HDR, plastic skin, warped geometry, invented key facts, rewritten text, loss of fine detail, and over-filtered color.`,
      `Subject-specific guardrails: ${neg}.`
    ].join(" ");
  }

  /* 返回 { aiNatural, aiBeauty } */
  function buildPair(classification) {
    return {
      aiNatural: build(classification.type, classification.direction, "natural"),
      aiBeauty: build(classification.type, classification.direction, "beauty")
    };
  }

  return { build, buildPair };
})();

if (typeof module !== "undefined" && module.exports) module.exports = { PromptBuilder };
