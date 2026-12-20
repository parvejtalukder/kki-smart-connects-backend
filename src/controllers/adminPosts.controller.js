import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";
import {
  resolveFeaturedMediaId,
  validatePostPayload,
} from "../services/postPayload.js";
import { createUniqueSlug, slugify } from "./authors.controller.js";

const POST_STATUSES = new Set(["draft", "published"]);
const AUTHOR_PROJECTION = {
  _id: 1,
  publicName: 1,
  slug: 1,
  photoURL: 1,
  verified: 1,
  userId: 1,
};
const OWNER_PROJECTION = {
  _id: 1,
  displayName: 1,
  email: 1,
};

const collections = () => {
  const db = getDB();

  return {
    authors: db.collection("authors"),
    posts: db.collection("posts"),
    users: db.collection("users"),
  };
};

const isValidId = (value) => ObjectId.isValid(value);

const withRelations = (post, author, owner) => ({
  ...post,
  author: author
    ? {
        _id: author._id,
        publicName: author.publicName || "",
        slug: author.slug || "",
        photoURL: author.photoURL || null,
        verified: author.verified === true,
      }
    : null,
  owner: owner
    ? {
        _id: owner._id,
        displayName: owner.displayName || "",
        email: owner.email || "",
      }
    : null,
});

const readAuthor = async (rawAuthorId) => {
  const authorId =
    typeof rawAuthorId === "string" ? rawAuthorId.trim() : "";

  if (!isValidId(authorId)) {
    return { error: "Choose a valid author." };
  }

  const author = await collections().authors.findOne(
    { _id: new ObjectId(authorId) },
    { projection: AUTHOR_PROJECTION }
  );

  if (!author) {
    return { error: "Choose a valid author." };
  }

  return { author };
};

export const getAdminPost = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    const { authors, posts, users } = collections();
    const post = await posts.findOne({ _id: new ObjectId(id) });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    const [author, owner] = await Promise.all([
      post.authorId
        ? authors.findOne(
            { _id: post.authorId },
            { projection: AUTHOR_PROJECTION }
          )
        : Promise.resolve(null),
      post.userId
        ? users.findOne(
            { _id: post.userId },
            { projection: OWNER_PROJECTION }
          )
        : Promise.resolve(null),
    ]);

    return res.status(200).json({
      success: true,
      message: "Post retrieved successfully.",
      post: withRelations(post, author, owner),
    });
  } catch (error) {
    return next(error);
  }
};

export const createAdminPost = async (req, res, next) => {
  try {
    const body = req.body || {};
    const { data, error } = validatePostPayload(body);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const authorResult = await readAuthor(body.authorId);

    if (authorResult.error) {
      return res.status(400).json({
        success: false,
        message: authorResult.error,
      });
    }

    const status =
      body.status === undefined
        ? "draft"
        : typeof body.status === "string"
          ? body.status.trim()
          : "";

    if (!POST_STATUSES.has(status)) {
      return res.status(400).json({
        success: false,
        message: "Publication status must be draft or published.",
      });
    }

    const { author } = authorResult;

    if (status === "published" && author.verified !== true) {
      return res.status(409).json({
        success: false,
        message: "Only a verified author's work can be published.",
      });
    }

    const mediaField = await resolveFeaturedMediaId(body);

    if (mediaField.error) {
      return res.status(400).json({
        success: false,
        message: mediaField.error,
      });
    }

    const { posts } = collections();
    const now = new Date();
    const document = {
      ...data,
      authorId: author._id,
      userId: author.userId || req.adminUser._id,
      order: 1,
      status,
      createdAt: now,
      updatedAt: now,
    };

    if (status === "published") {
      document.slug = await createUniqueSlug(posts, slugify(data.title));
      document.publishedAt = now;
      document.publishedBy = req.adminUser._id;
    }

    if (mediaField.provided && mediaField.value) {
      document.featuredMediaId = mediaField.value;
    }

    const result = await posts.insertOne(document);

    return res.status(201).json({
      success: true,
      message:
        status === "published"
          ? "Publication created and published successfully."
          : "Publication draft created successfully.",
      post: withRelations(
        { ...document, _id: result.insertedId },
        author,
        null
      ),
    });
  } catch (error) {
    return next(error);
  }
};

export const updateAdminPost = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    const { authors, posts, users } = collections();
    const existing = await posts.findOne({ _id: new ObjectId(id) });

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    const body = req.body || {};
    const { data, error } = validatePostPayload(body, { partial: true });

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const updates = { ...data };
    const unset = {};

    if (Object.prototype.hasOwnProperty.call(body, "authorId")) {
      const authorResult = await readAuthor(body.authorId);

      if (authorResult.error) {
        return res.status(400).json({
          success: false,
          message: authorResult.error,
        });
      }

      if (existing.status === "published" && authorResult.author.verified !== true) {
        return res.status(409).json({
          success: false,
          message: "Only a verified author's work can be published.",
        });
      }

      updates.authorId = authorResult.author._id;

      if (authorResult.author.userId) {
        updates.userId = authorResult.author.userId;
      }
    }

    const mediaField = await resolveFeaturedMediaId(body);

    if (mediaField.error) {
      return res.status(400).json({
        success: false,
        message: mediaField.error,
      });
    }

    if (!Object.keys(updates).length && !mediaField.provided) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one field to update.",
      });
    }

    if (mediaField.provided) {
      if (mediaField.value) {
        updates.featuredMediaId = mediaField.value;
      } else {
        unset.featuredMediaId = "";
      }
    }

    const update = { $set: { ...updates, updatedAt: new Date() } };

    if (Object.keys(unset).length) {
      update.$unset = unset;
    }

    const updated = await posts.findOneAndUpdate(
      { _id: existing._id },
      update,
      { returnDocument: "after" }
    );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    const [author, owner] = await Promise.all([
      updated.authorId
        ? authors.findOne(
            { _id: updated.authorId },
            { projection: AUTHOR_PROJECTION }
          )
        : Promise.resolve(null),
      updated.userId
        ? users.findOne(
            { _id: updated.userId },
            { projection: OWNER_PROJECTION }
          )
        : Promise.resolve(null),
    ]);

    return res.status(200).json({
      success: true,
      message: "Publication updated successfully.",
      post: withRelations(updated, author, owner),
    });
  } catch (error) {
    return next(error);
  }
};

export const deleteAdminPost = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    const { posts } = collections();
    const result = await posts.deleteOne({ _id: new ObjectId(id) });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Publication deleted successfully.",
    });
  } catch (error) {
    return next(error);
  }
};
