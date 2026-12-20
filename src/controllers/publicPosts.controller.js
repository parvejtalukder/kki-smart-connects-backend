import { getDB } from "../config/mongodb.js";
import { attachFeaturedImages } from "../services/publicPost.helpers.js";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 30;
const MAX_SEARCH_LENGTH = 100;
const MAX_CATEGORY_LENGTH = 50;
const EXCERPT_LENGTH = 280;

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

const readCategory = (value) => {
  const category = typeof value === "string" ? value.trim() : "";

  if (!category) {
    return { category: "" };
  }

  if (category.length > MAX_CATEGORY_LENGTH) {
    return {
      category: "",
      error: `Category must be ${MAX_CATEGORY_LENGTH} characters or fewer.`,
    };
  }

  return { category };
};

const baseStages = () => [
  { $match: { status: "published" } },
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
  {
    $lookup: {
      from: "users",
      localField: "userId",
      foreignField: "_id",
      as: "owner",
    },
  },
  { $unwind: { path: "$owner", preserveNullAndEmptyArrays: true } },
];

const publicPostProjection = {
  _id: 1,
  slug: 1,
  title: 1,
  category: 1,
  theme: 1,
  wordCount: 1,
  publishedAt: "$feedDate",
  excerpt: { $substrCP: ["$content", 0, EXCERPT_LENGTH] },
  featuredMediaId: 1,
  featuredImageId: 1,
  featuredImage: 1,
  imageId: 1,
  featuredMedia: 1,
  author: {
    _id: "$author._id",
    publicName: {
      $cond: [
        { $gt: [{ $strLenCP: { $ifNull: ["$author.publicName", ""] } }, 0] },
        "$author.publicName",
        { $ifNull: ["$owner.displayName", null] },
      ],
    },
    slug: "$author.slug",
  },
};

export const getPublishedPosts = async (req, res, next) => {
  try {
    const { pattern, error: searchError } = buildSearchPattern(req.query.q);

    if (searchError) {
      return res.status(400).json({ success: false, message: searchError });
    }

    const { category, error: categoryError } = readCategory(req.query.category);

    if (categoryError) {
      return res.status(400).json({ success: false, message: categoryError });
    }

    const { page, limit, skip } = parsePagination(req.query);

    const filterStages = [];

    if (pattern) {
      filterStages.push({
        $match: {
          $or: [
            { title: pattern },
            { content: pattern },
            { theme: pattern },
            { category: pattern },
            { "author.publicName": pattern },
          ],
        },
      });
    }

    if (category) {
      filterStages.push({ $match: { category } });
    }

    const pipeline = [
      ...baseStages(),
      {
        $facet: {
          items: [
            ...filterStages,
            { $sort: { feedDate: -1, _id: -1 } },
            { $skip: skip },
            { $limit: limit },
            { $project: publicPostProjection },
          ],
          total: [...filterStages, { $count: "count" }],
          categories: [
            { $group: { _id: "$category", count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
            { $project: { _id: 0, category: "$_id", count: 1 } },
          ],
        },
      },
    ];

    const result = await getDB().collection("posts").aggregate(pipeline).toArray();
    const first = result?.[0];
    const categories = (first?.categories ?? []).filter(
      (item) => item?.category
    );
    const posts = await attachFeaturedImages(first?.items ?? []);

    return res.status(200).json({
      success: true,
      message: "Published works retrieved successfully.",
      posts,
      categories,
      pagination: buildPagination(page, limit, first?.total?.[0]?.count ?? 0),
    });
  } catch (error) {
    return next(error);
  }
};

