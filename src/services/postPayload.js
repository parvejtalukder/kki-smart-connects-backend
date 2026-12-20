import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";

export const ALLOWED_POST_CATEGORIES = new Set([
  "Poem",
  "Article",
  "Story",
  "Essay",
]);
export const MAX_TITLE_LENGTH = 150;
export const MAX_THEME_LENGTH = 150;
export const MIN_CONTENT_LENGTH = 50;
export const MAX_CONTENT_LENGTH = 20000;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

const hasOwn = (value, key) =>
  Object.prototype.hasOwnProperty.call(value ?? {}, key);

const buildWordCount = (content) =>
  content.split(/\s+/).filter(Boolean).length;

export const validatePostPayload = (body, { partial = false } = {}) => {
  const input = body ?? {};
  const data = {};

  if (!partial || hasOwn(input, "title")) {
    const title = typeof input.title === "string" ? input.title.trim() : "";

    if (!title || title.length > MAX_TITLE_LENGTH) {
      return {
        error: `Title must be between 1 and ${MAX_TITLE_LENGTH} characters.`,
      };
    }

    data.title = title;
  }

  if (!partial || hasOwn(input, "theme")) {
    if (input.theme === undefined || input.theme === null) {
      data.theme = "";
    } else if (
      typeof input.theme !== "string" ||
      input.theme.trim().length > MAX_THEME_LENGTH
    ) {
      return {
        error: `Theme must be text with ${MAX_THEME_LENGTH} characters or fewer.`,
      };
    } else {
      data.theme = input.theme.trim();
    }
  }

  if (!partial || hasOwn(input, "content")) {
    const content =
      typeof input.content === "string" ? input.content.trim() : "";

    if (
      content.length < MIN_CONTENT_LENGTH ||
      content.length > MAX_CONTENT_LENGTH
    ) {
      return {
        error: `Content must be between ${MIN_CONTENT_LENGTH} and ${MAX_CONTENT_LENGTH} characters.`,
      };
    }

    data.content = content;
    data.wordCount = buildWordCount(content);
  }

  if (!partial || hasOwn(input, "category")) {
    const category =
      typeof input.category === "string" ? input.category.trim() : "";

    if (!ALLOWED_POST_CATEGORIES.has(category)) {
      return { error: "Choose a valid category." };
    }

    data.category = category;
  }

  return { data };
};

export const resolveFeaturedMediaId = async (body) => {
  const input = body ?? {};

  if (!hasOwn(input, "featuredMediaId")) {
    return { provided: false };
  }

  const raw = input.featuredMediaId;

  if (raw === null || raw === undefined || raw === "") {
    return { provided: true, value: null };
  }

  if (typeof raw !== "string" || !OBJECT_ID_PATTERN.test(raw.trim())) {
    return { provided: true, error: "Choose a valid featured image." };
  }

  const media = await getDB()
    .collection("media")
    .findOne(
      { _id: new ObjectId(raw.trim()), status: "active" },
      { projection: { _id: 1 } }
    );

  if (!media) {
    return { provided: true, error: "Choose an active media item." };
  }

  return { provided: true, value: media._id };
};
