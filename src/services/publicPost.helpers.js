import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const MEDIA_ID_FIELDS = ["featuredMediaId", "featuredImageId", "imageId"];
const MEDIA_OBJECT_FIELDS = ["featuredMedia", "featuredImage"];
const MEDIA_REFERENCE_FIELDS = [...MEDIA_ID_FIELDS, ...MEDIA_OBJECT_FIELDS];

const normalizeText = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

export const buildExcerpt = (post, length = 240) => {
  const explicit = [post?.excerpt, post?.subtitle, post?.standfirst].find(
    (value) => typeof value === "string" && value.trim()
  );
  const source =
    explicit || (typeof post?.content === "string" ? post.content : post);
  const text = normalizeText(source);

  if (!text) return "";

  return text.length > length ? `${text.slice(0, length).trimEnd()}...` : text;
};

const isUrl = (value) =>
  /^https?:\/\//i.test(typeof value === "string" ? value.trim() : "");

const toObjectId = (value) => {
  if (value instanceof ObjectId) return value;

  if (typeof value === "string") {
    const trimmed = value.trim();

    if (OBJECT_ID_PATTERN.test(trimmed)) {
      return new ObjectId(trimmed);
    }
  }

  return null;
};

const readObjectReference = (value) => {
  if (!value || typeof value !== "object") return null;

  const id =
    value._id ||
    value.id ||
    value.mediaId ||
    value.featuredMediaId ||
    value.featuredImageId;

  const url =
    value.url ||
    value.secure_url ||
    value.secureUrl ||
    value.src ||
    "";

  if (id) {
    return {
      id: toObjectId(id),
      rawId: id,
      url: isUrl(url) ? url.trim() : "",
      alt: typeof value.alt === "string" ? value.alt : "",
      caption: typeof value.caption === "string" ? value.caption : "",
    };
  }

  if (isUrl(url)) {
    return {
      id: null,
      rawId: null,
      url: url.trim(),
      alt: typeof value.alt === "string" ? value.alt : "",
      caption: typeof value.caption === "string" ? value.caption : "",
    };
  }

  return null;
};

const readReferenceValue = (value) => {
  if (!value) return null;

  if (value instanceof ObjectId) {
    return { id: value, rawId: value, url: "", alt: "", caption: "" };
  }

  const objectReference = readObjectReference(value);

  if (objectReference) return objectReference;

  if (typeof value === "string") {
    const id = toObjectId(value);

    if (id) {
      return { id, rawId: value, url: "", alt: "", caption: "" };
    }

    if (isUrl(value)) {
      return { id: null, rawId: null, url: value.trim(), alt: "", caption: "" };
    }
  }

  return null;
};

const extractMediaReference = (post) => {
  if (!post) return null;

  for (const field of [...MEDIA_ID_FIELDS, ...MEDIA_OBJECT_FIELDS]) {
    const reference = readReferenceValue(post[field]);

    if (reference) return reference;
  }

  return null;
};

const isActiveMedia = (media) =>
  Boolean(media) && (!media.status || media.status === "active");

const mediaUrl = (media) =>
  media?.url || media?.secure_url || media?.secureUrl || media?.src || "";

const normalizeMedia = (media, reference) => {
  const url = mediaUrl(media) || reference?.url || "";

  if (!url) return null;

  return {
    _id: media?._id ?? reference?.id ?? null,
    url,
    alt: media?.alt || reference?.alt || "",
    caption: media?.caption || reference?.caption || "",
  };
};

const stripReferenceFields = (post) => {
  const copy = { ...post };

  MEDIA_REFERENCE_FIELDS.forEach((field) => {
    delete copy[field];
  });

  return copy;
};

export const attachFeaturedImages = async (posts = []) => {
  if (!Array.isArray(posts) || posts.length === 0) return [];

  const references = posts.map(extractMediaReference);
  const ids = [];
  const urls = [];

  references.forEach((reference) => {
    if (!reference) return;

    if (reference.id) ids.push(reference.id);
    if (reference.url) urls.push(reference.url);
  });

  const mediaDocs = [];
  const media = getDB().collection("media");

  if (ids.length || urls.length) {
    const conditions = [];

    if (ids.length) conditions.push({ _id: { $in: [...new Set(ids)] } });
    if (urls.length) conditions.push({ url: { $in: [...new Set(urls)] } });

    const docs = await media
      .find(
        { $or: conditions },
        {
          projection: {
            _id: 1,
            url: 1,
            alt: 1,
            caption: 1,
            title: 1,
            status: 1,
            secure_url: 1,
            secureUrl: 1,
            src: 1,
          },
        }
      )
      .toArray();

    mediaDocs.push(...docs);
  }

  const mediaById = new Map(
    mediaDocs.map((doc) => [String(doc._id), doc])
  );
  const mediaByUrl = new Map();

  mediaDocs.forEach((doc) => {
    const url = mediaUrl(doc);

    if (url) mediaByUrl.set(url, doc);
  });

  return posts.map((post, index) => {
    const reference = references[index];
    let featuredImage = null;

    if (reference) {
      const matchedMedia = reference.id
        ? mediaById.get(String(reference.id)) || null
        : reference.url
          ? mediaByUrl.get(reference.url) || null
          : null;

      if (matchedMedia) {
        featuredImage = isActiveMedia(matchedMedia)
          ? normalizeMedia(matchedMedia, reference)
          : null;
      } else if (reference.url) {
        featuredImage = normalizeMedia(null, reference);
      }
    }

    return {
      ...stripReferenceFields(post),
      featuredImage,
    };
  });
};
