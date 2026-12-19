import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";
import { createUniqueSlug, slugify } from "./authors.controller.js";

const SLUG_PATTERN = /^[a-z0-9-]{1,60}$/;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const RELATED_LIMIT = 3;
const RECENT_LIMIT = 4;
const EXCERPT_LENGTH = 200;

const collections = () => {
  const db = getDB();

  return {
    users: db.collection("users"),
    authors: db.collection("authors"),
    posts: db.collection("posts"),
  };
};

const sendNotFound = (res) =>
  res.status(404).json({
    success: false,
    message: "Article not found.",
  });

const buildIdentifierFilter = (value) => {
  const identifier = typeof value === "string" ? value.trim() : "";

  if (OBJECT_ID_PATTERN.test(identifier)) {
    return { _id: new ObjectId(identifier) };
  }

  if (SLUG_PATTERN.test(identifier)) {
    return { slug: identifier };
  }

  return null;
};

const summaryStages = (match, limit) => [
  { $match: match },
  { $addFields: { feedDate: { $ifNull: ["$publishedAt", "$createdAt"] } } },
  {
    $lookup: {
      from: "authors",
      localField: "authorId",
      foreignField: "_id",
      as: "author",
    },
  },
  { $unwind: "$author" },
  { $match: { "author.verified": true } },
  { $sort: { feedDate: -1, _id: -1 } },
  { $limit: limit },
  {
    $project: {
      _id: 1,
      slug: 1,
      title: 1,
      category: 1,
      theme: 1,
      wordCount: 1,
      publishedAt: "$feedDate",
      excerpt: { $substrCP: ["$content", 0, EXCERPT_LENGTH] },
      author: {
        _id: "$author._id",
        publicName: { $ifNull: ["$author.publicName", null] },
        slug: "$author.slug",
      },
    },
  },
];

const categoryCounts = () =>
  collections()
    .posts.aggregate([
      { $match: { status: "published" } },
      {
        $lookup: {
          from: "authors",
          localField: "authorId",
          foreignField: "_id",
          as: "author",
        },
      },
      { $unwind: "$author" },
      { $match: { "author.verified": true } },
      { $group: { _id: "$category", count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $project: { _id: 0, category: "$_id", count: 1 } },
    ])
    .toArray();

export const getPublicArticle = async (req, res, next) => {
  try {
    const filter = buildIdentifierFilter(req.params.slug);

    if (!filter) {
      return sendNotFound(res);
    }

    const { users, authors, posts } = collections();
    const post = await posts.findOne({ ...filter, status: "published" });

    if (!post) {
      return sendNotFound(res);
    }

    const author = post.authorId
      ? await authors.findOne({ _id: post.authorId })
      : null;

    if (!author || author.verified !== true) {
      return sendNotFound(res);
    }

    const account = post.userId
      ? await users.findOne(
          { _id: post.userId },
          { projection: { displayName: 1, photoURL: 1 } }
        )
      : null;

    let slug = typeof post.slug === "string" ? post.slug.trim() : "";

    if (!slug) {
      const candidate = await createUniqueSlug(posts, slugify(post.title));
      const updated = await posts.updateOne(
        { _id: post._id, slug: { $exists: false } },
        { $set: { slug: candidate, updatedAt: new Date() } }
      );

      if (updated.matchedCount === 0) {
        const current = await posts.findOne(
          { _id: post._id },
          { projection: { slug: 1 } }
        );

        slug = current?.slug ?? candidate;
      } else {
        slug = candidate;
      }
    }

    const [related, recentPool, categories] = await Promise.all([
      posts
        .aggregate(
          summaryStages(
            {
              status: "published",
              category: post.category,
              _id: { $ne: post._id },
            },
            RELATED_LIMIT
          )
        )
        .toArray(),
      posts
        .aggregate(
          summaryStages(
            { status: "published", _id: { $ne: post._id } },
            RECENT_LIMIT + RELATED_LIMIT
          )
        )
        .toArray(),
      categoryCounts(),
    ]);

    const relatedIds = new Set(related.map((item) => String(item._id)));
    const recent = recentPool
      .filter((item) => !relatedIds.has(String(item._id)))
      .slice(0, RECENT_LIMIT);

    const publicName =
      String(author.publicName ?? "").trim() ||
      String(account?.displayName ?? "").trim() ||
      "Author";

    return res.status(200).json({
      success: true,
      message: "Article retrieved successfully.",
      article: {
        _id: post._id,
        slug,
        title: post.title,
        category: post.category,
        theme: post.theme ?? "",
        content: typeof post.content === "string" ? post.content : "",
        wordCount: post.wordCount ?? 0,
        publishedAt: post.publishedAt ?? post.createdAt ?? null,
        featuredImage: null,
        author: {
          _id: author._id,
          publicName,
          slug: author.slug ?? "",
          photoURL: author.photoURL || account?.photoURL || null,
        },
      },
      related,
      recent,
      categories,
    });
  } catch (error) {
    return next(error);
  }
};
