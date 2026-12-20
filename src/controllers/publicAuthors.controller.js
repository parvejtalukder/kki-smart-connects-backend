import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";
import {
  attachFeaturedImages,
  buildExcerpt,
} from "../services/publicPost.helpers.js";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 30;
const MAX_SEARCH_LENGTH = 100;

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const SLUG_PATTERN = /^[a-z0-9-]{1,60}$/;

const collections = () => {
  const db = getDB();

  return {
    users: db.collection("users"),
    authors: db.collection("authors"),
    posts: db.collection("posts"),
  };
};

const parsePagination = (query) => {
  const page = Number.parseInt(query.page, 10);
  const limit = Number.parseInt(query.limit, 10);

  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safeLimit =
    Number.isInteger(limit) && limit > 0
      ? Math.min(limit, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

  return {
    page: safePage,
    limit: safeLimit,
    skip: (safePage - 1) * safeLimit,
  };
};

const buildPagination = (page, limit, total) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildSearchPattern = (value) => {
  const search = typeof value === "string" ? value.trim() : "";

  if (!search) {
    return { pattern: null };
  }

  if (search.length > MAX_SEARCH_LENGTH) {
    return {
      pattern: null,
      error: `Search text must be ${MAX_SEARCH_LENGTH} characters or fewer.`,
    };
  }

  return { pattern: new RegExp(escapeRegex(search), "i") };
};

const buildAuthorFilter = (value) => {
  const identifier = typeof value === "string" ? value.trim() : "";

  if (OBJECT_ID_PATTERN.test(identifier)) {
    return { _id: new ObjectId(identifier) };
  }

  if (SLUG_PATTERN.test(identifier)) {
    return { slug: identifier };
  }

  return null;
};

export const getPublicAuthor = async (req, res, next) => {
  try {
    const authorFilter = buildAuthorFilter(req.params.id);

    if (!authorFilter) {
      return res.status(404).json({
        success: false,
        message: "Author not found.",
      });
    }

    const { users, authors, posts } = collections();
    const author = await authors.findOne({ ...authorFilter, verified: true });

    if (!author) {
      return res.status(404).json({
        success: false,
        message: "Author not found.",
      });
    }

    const { page, limit, skip } = parsePagination(req.query);
    const publishedFilter = { authorId: author._id, status: "published" };

    const [account, authorPosts, total] = await Promise.all([
      author.userId
        ? users.findOne(
            { _id: author.userId },
            {
              projection: {
                displayName: 1,
                photoURL: 1,
                bio: 1,
                gender: 1,
                socialLinks: 1,
              },
            }
          )
        : Promise.resolve(null),
      posts
        .find(publishedFilter, {
          projection: {
            order: 1,
            slug: 1,
            title: 1,
            category: 1,
            theme: 1,
            content: 1,
            wordCount: 1,
            publishedAt: 1,
            featuredMediaId: 1,
            featuredImageId: 1,
            featuredImage: 1,
            imageId: 1,
            featuredMedia: 1,
          },
        })
        .sort({ publishedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      posts.countDocuments(publishedFilter),
    ]);

    const postsWithMedia = await attachFeaturedImages(authorPosts);
    const resolvedPosts = postsWithMedia.map((post) => ({
      ...post,
      excerpt: buildExcerpt(post),
    }));

    const publicName =
      account?.displayName?.trim() ||
      author.publicName?.trim() ||
      "Author";

    return res.status(200).json({
      success: true,
      message: "Author retrieved successfully.",
      author: {
        _id: author._id,
        publicName,
        slug: author.slug,
        photoURL: account?.photoURL || author.photoURL || null,
        bio: typeof account?.bio === "string" ? account.bio : "",
        gender: typeof account?.gender === "string" ? account.gender : "",
        socialLinks:
          account?.socialLinks && typeof account.socialLinks === "object"
            ? account.socialLinks
            : {},
        verified: true,
        createdAt: author.createdAt ?? null,
      },
      posts: resolvedPosts,
      pagination: buildPagination(page, limit, total),
      counts: {
        publishedPosts: total,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const getPublicAuthors = async (req, res, next) => {
  try {
    const { pattern, error } = buildSearchPattern(req.query.q);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const { page, limit, skip } = parsePagination(req.query);

    const pipeline = [
      { $match: { verified: true } },
      {
        $lookup: {
          from: "users",
          let: { userId: "$userId" },
          pipeline: [
            { $match: { $expr: { $eq: ["$_id", "$$userId"] } } },
            {
              $project: {
                _id: 0,
                displayName: 1,
                photoURL: 1,
                bio: 1,
                gender: 1,
                socialLinks: 1,
              },
            },
          ],
          as: "account",
        },
      },
      { $unwind: { path: "$account", preserveNullAndEmptyArrays: true } },
    ];

    if (pattern) {
      pipeline.push({
        $match: {
          $or: [
            { publicName: pattern },
            { slug: pattern },
            { "account.displayName": pattern },
          ],
        },
      });
    }

    pipeline.push(
      {
        $sort: {
          displayName: { $ifNull: ["$account.displayName", "$publicName"] },
          _id: 1,
        },
      },
      {
        $project: {
          _id: 1,
          publicName: {
            $ifNull: ["$account.displayName", "$publicName"],
          },
          slug: 1,
          photoURL: { $ifNull: ["$account.photoURL", "$photoURL"] },
          bio: { $ifNull: ["$account.bio", ""] },
          gender: { $ifNull: ["$account.gender", ""] },
          socialLinks: { $ifNull: ["$account.socialLinks", {}] },
          createdAt: 1,
        },
      },
      {
        $facet: {
          items: [{ $skip: skip }, { $limit: limit }],
          total: [{ $count: "count" }],
        },
      }
    );

    const result = await collections().authors.aggregate(pipeline).toArray();
    const items = result?.[0]?.items ?? [];
    const total = result?.[0]?.total?.[0]?.count ?? 0;

    return res.status(200).json({
      success: true,
      message: "Authors retrieved successfully.",
      authors: items,
      pagination: buildPagination(page, limit, total),
    });
  } catch (error) {
    return next(error);
  }
};

