import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";
import { ALLOWED_TYPES, createUniqueSlug, slugify } from "./authors.controller.js";

const APPLICATION_STATUSES = ["submitted", "under_review", "approved", "rejected"];
const REVIEW_ACTIONS = ["under_review", "approved", "rejected"];
const POST_STATUSES = ["draft", "pending", "published"];

const APPLICATION_TRANSITIONS = {
  submitted: ["under_review", "approved", "rejected"],
  under_review: ["approved", "rejected"],
  approved: [],
  rejected: [],
};

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_SEARCH_LENGTH = 100;
const MAX_NOTE_LENGTH = 500;
const CONTENT_PREVIEW_LENGTH = 180;

const collections = () => {
  const db = getDB();

  return {
    users: db.collection("users"),
    authors: db.collection("authors"),
    applications: db.collection("applications"),
    posts: db.collection("posts"),
  };
};

const isValidId = (value) => ObjectId.isValid(value);

const sendInvalidId = (res, label) =>
  res.status(400).json({
    success: false,
    message: `Invalid ${label} ID.`,
  });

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

const facetStages = (skip, limit) => ({
  $facet: {
    items: [{ $skip: skip }, { $limit: limit }],
    total: [{ $count: "count" }],
  },
});

const readFacetResult = (result) => {
  const first = result?.[0];

  return {
    items: first?.items ?? [],
    total: first?.total?.[0]?.count ?? 0,
  };
};

export const getApplications = async (req, res, next) => {
  try {
    const { status, type } = req.query;

    if (status !== undefined && !APPLICATION_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid application status.",
      });
    }

    if (type !== undefined && !ALLOWED_TYPES.has(type)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid submission category.",
      });
    }

    const { pattern, error } = buildSearchPattern(req.query.q);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const { page, limit, skip } = parsePagination(req.query);

    const match = {};

    if (status) match.status = status;
    if (type) match.type = type;

    const pipeline = [
      { $match: match },
      { $sort: { submittedAt: -1, _id: -1 } },
      {
        $lookup: {
          from: "users",
          localField: "userId",
          foreignField: "_id",
          as: "applicant",
        },
      },
      { $unwind: { path: "$applicant", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "authors",
          localField: "authorId",
          foreignField: "_id",
          as: "author",
        },
      },
      { $unwind: { path: "$author", preserveNullAndEmptyArrays: true } },
    ];

    if (pattern) {
      pipeline.push({
        $match: {
          $or: [
            { "applicant.displayName": pattern },
            { "applicant.email": pattern },
          ],
        },
      });
    }

    pipeline.push(
      {
        $project: {
          _id: 1,
          type: 1,
          status: 1,
          submittedAt: 1,
          createdAt: 1,
          reviewedAt: 1,
          postCount: { $size: { $ifNull: ["$postIds", []] } },
          applicant: {
            _id: "$applicant._id",
            displayName: "$applicant.displayName",
            email: "$applicant.email",
            photoURL: "$applicant.photoURL",
          },
          author: {
            _id: "$author._id",
            publicName: "$author.publicName",
            slug: "$author.slug",
            verified: { $ifNull: ["$author.verified", false] },
          },
        },
      },
      facetStages(skip, limit)
    );

    const result = await collections().applications.aggregate(pipeline).toArray();
    const { items, total } = readFacetResult(result);

    return res.status(200).json({
      success: true,
      message: "Applications retrieved successfully.",
      applications: items,
      pagination: buildPagination(page, limit, total),
    });
  } catch (error) {
    return next(error);
  }
};

export const getApplication = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return sendInvalidId(res, "application");
    }

    const { users, authors, applications, posts } = collections();
    const application = await applications.findOne({ _id: new ObjectId(id) });

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application not found.",
      });
    }

    const [applicant, author, applicationPosts] = await Promise.all([
      users.findOne(
        { _id: application.userId },
        {
          projection: {
            displayName: 1,
            email: 1,
            photoURL: 1,
            bio: 1,
            gender: 1,
            language: 1,
            status: 1,
            createdAt: 1,
          },
        }
      ),
      authors.findOne({ _id: application.authorId }),
      posts
        .find({ applicationId: application._id })
        .sort({ order: 1, _id: 1 })
        .toArray(),
    ]);

    if (!author) {
      return res.status(409).json({
        success: false,
        message: "This application has no valid author record.",
      });
    }

    if (!applicant) {
      return res.status(409).json({
        success: false,
        message: "This application has no valid applicant record.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Application retrieved successfully.",
      application: {
        ...application,
        postCount: applicationPosts.length,
      },
      applicant,
      author,
      posts: applicationPosts,
    });
  } catch (error) {
    return next(error);
  }
};

export const updateApplicationStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, note } = req.body || {};

    if (!isValidId(id)) {
      return sendInvalidId(res, "application");
    }

    if (!REVIEW_ACTIONS.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Review status must be under_review, approved, or rejected.",
      });
    }

    let reviewNote = "";

    if (note !== undefined && note !== null) {
      if (typeof note !== "string" || note.trim().length > MAX_NOTE_LENGTH) {
        return res.status(400).json({
          success: false,
          message: `Review note must be text with ${MAX_NOTE_LENGTH} characters or fewer.`,
        });
      }

      reviewNote = note.trim();
    }

    const { users, authors, applications } = collections();
    const application = await applications.findOne({ _id: new ObjectId(id) });

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application not found.",
      });
    }

    const allowedTransitions = APPLICATION_TRANSITIONS[application.status] ?? [];

    if (!allowedTransitions.includes(status)) {
      return res.status(409).json({
        success: false,
        message: `An application cannot move from ${application.status} to ${status}.`,
      });
    }

    const author = await authors.findOne({ _id: application.authorId });

    if (!author) {
      return res.status(409).json({
        success: false,
        message: "This application has no valid author record.",
      });
    }

    if (String(author.userId) !== String(application.userId)) {
      return res.status(409).json({
        success: false,
        message:
          "This application and its author record do not belong to the same account.",
      });
    }

    const now = new Date();
    const previousStatus = application.status;

    const reviewFields = {
      status,
      reviewedBy: req.adminUser._id,
      reviewedAt: now,
      updatedAt: now,
    };

    if (reviewNote) {
      reviewFields.reviewNote = reviewNote;
    }

    const updatedApplication = await applications.findOneAndUpdate(
      { _id: application._id, status: previousStatus },
      { $set: reviewFields },
      { returnDocument: "after" }
    );

    if (!updatedApplication) {
      return res.status(409).json({
        success: false,
        message: "This application was already reviewed. Reload and try again.",
      });
    }

    let updatedAuthor = author;

    if (status === "approved") {
      try {
        const account = await users.findOne(
          { _id: application.userId },
          { projection: { displayName: 1, photoURL: 1 } }
        );

        const authorFields = {
          verified: true,
          verifiedAt: now,
          verifiedBy: req.adminUser._id,
          updatedAt: now,
        };

        const publicName = String(account?.displayName || "").trim();

        if (publicName) {
          authorFields.publicName = publicName;
        }

        if (account) {
          authorFields.photoURL = account.photoURL ?? null;
        }

        const verifiedAuthor = await authors.findOneAndUpdate(
          { _id: author._id },
          { $set: authorFields },
          { returnDocument: "after" }
        );

        if (!verifiedAuthor) {
          throw new Error("Author verification update failed.");
        }

        updatedAuthor = verifiedAuthor;
      } catch (error) {
        await applications.updateOne(
          { _id: application._id, status },
          {
            $set: { status: previousStatus, updatedAt: new Date() },
            $unset: { reviewedBy: "", reviewedAt: "", reviewNote: "" },
          }
        );

        throw error;
      }
    }

    const messages = {
      under_review: "Application marked as under review.",
      approved: "Application approved. The author is now verified.",
      rejected: "Application rejected.",
    };

    return res.status(200).json({
      success: true,
      message: messages[status],
      application: updatedApplication,
      author: {
        _id: updatedAuthor._id,
        verified: updatedAuthor.verified ?? false,
        verifiedAt: updatedAuthor.verifiedAt ?? null,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const getAuthors = async (req, res, next) => {
  try {
    const { verified } = req.query;
    let verifiedFilter;

    if (verified !== undefined) {
      if (verified !== "true" && verified !== "false") {
        return res.status(400).json({
          success: false,
          message: "The verified filter must be true or false.",
        });
      }

      verifiedFilter = verified === "true";
    }

    const { pattern, error } = buildSearchPattern(req.query.q);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const { page, limit, skip } = parsePagination(req.query);

    const pipeline = [];

    if (verifiedFilter !== undefined) {
      pipeline.push({
        $match: {
          $expr: { $eq: [{ $ifNull: ["$verified", false] }, verifiedFilter] },
        },
      });
    }

    pipeline.push(
      {
        $lookup: {
          from: "users",
          localField: "userId",
          foreignField: "_id",
          as: "account",
        },
      },
      { $unwind: { path: "$account", preserveNullAndEmptyArrays: true } }
    );

    if (pattern) {
      pipeline.push({
        $match: {
          $or: [
            { publicName: pattern },
            { slug: pattern },
            { "account.displayName": pattern },
            { "account.email": pattern },
          ],
        },
      });
    }

    pipeline.push(
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $lookup: {
          from: "posts",
          let: { authorId: "$_id" },
          pipeline: [
            { $match: { $expr: { $eq: ["$authorId", "$$authorId"] } } },
            { $match: { status: "published" } },
            { $count: "count" },
          ],
          as: "publishedPosts",
        },
      },
      {
        $project: {
          _id: 1,
          publicName: 1,
          slug: 1,
          photoURL: 1,
          verified: { $ifNull: ["$verified", false] },
          verifiedAt: 1,
          createdAt: 1,
          updatedAt: 1,
          publishedCount: {
            $ifNull: [{ $arrayElemAt: ["$publishedPosts.count", 0] }, 0],
          },
          account: {
            _id: "$account._id",
            displayName: "$account.displayName",
            email: "$account.email",
            photoURL: "$account.photoURL",
            language: "$account.language",
            status: "$account.status",
            role: "$account.role",
          },
        },
      },
      facetStages(skip, limit)
    );

    const result = await collections().authors.aggregate(pipeline).toArray();
    const { items, total } = readFacetResult(result);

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

export const updateAuthorVerification = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { verified } = req.body || {};

    if (!isValidId(id)) {
      return sendInvalidId(res, "author");
    }

    if (typeof verified !== "boolean") {
      return res.status(400).json({
        success: false,
        message: "Verified must be true or false.",
      });
    }

    const { authors } = collections();
    const author = await authors.findOne({ _id: new ObjectId(id) });

    if (!author) {
      return res.status(404).json({
        success: false,
        message: "Author not found.",
      });
    }

    const authorResponse = {
      _id: author._id,
      publicName: author.publicName,
      slug: author.slug,
      verified: author.verified ?? false,
      verifiedAt: author.verifiedAt ?? null,
    };

    if ((author.verified ?? false) === verified) {
      return res.status(200).json({
        success: true,
        message: verified
          ? "Author is already verified."
          : "Author is already unverified.",
        author: authorResponse,
      });
    }

    const now = new Date();
    const update = verified
      ? {
          $set: {
            verified: true,
            verifiedAt: now,
            verifiedBy: req.adminUser._id,
            updatedAt: now,
          },
        }
      : {
          $set: { verified: false, updatedAt: now },
          $unset: { verifiedAt: "", verifiedBy: "" },
        };

    const updatedAuthor = await authors.findOneAndUpdate(
      { _id: author._id },
      update,
      { returnDocument: "after" }
    );

    if (!updatedAuthor) {
      return res.status(404).json({
        success: false,
        message: "Author not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: verified
        ? "Author verified successfully."
        : "Author verification revoked.",
      author: {
        _id: updatedAuthor._id,
        publicName: updatedAuthor.publicName,
        slug: updatedAuthor.slug,
        verified: updatedAuthor.verified ?? false,
        verifiedAt: updatedAuthor.verifiedAt ?? null,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const getPosts = async (req, res, next) => {
  try {
    const { status, category } = req.query;

    if (status !== undefined && !POST_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Post status must be draft, pending, or published.",
      });
    }

    if (category !== undefined && !ALLOWED_TYPES.has(category)) {
      return res.status(400).json({
        success: false,
        message: "Choose a valid submission category.",
      });
    }

    const { pattern, error } = buildSearchPattern(req.query.q);

    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const { page, limit, skip } = parsePagination(req.query);

    const match = {};

    if (status) match.status = status;
    if (category) match.category = category;

    const pipeline = [
      { $match: match },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $lookup: {
          from: "authors",
          localField: "authorId",
          foreignField: "_id",
          as: "author",
        },
      },
      { $unwind: { path: "$author", preserveNullAndEmptyArrays: true } },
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

    if (pattern) {
      pipeline.push({
        $match: {
          $or: [
            { title: pattern },
            { "author.publicName": pattern },
            { "owner.displayName": pattern },
            { "owner.email": pattern },
          ],
        },
      });
    }

    pipeline.push(
      {
        $project: {
          _id: 1,
          title: 1,
          theme: 1,
          category: 1,
          status: 1,
          slug: 1,
          wordCount: 1,
          applicationId: 1,
          createdAt: 1,
          updatedAt: 1,
          publishedAt: 1,
          contentPreview: {
            $substrCP: ["$content", 0, CONTENT_PREVIEW_LENGTH],
          },
          author: {
            _id: "$author._id",
            publicName: "$author.publicName",
            slug: "$author.slug",
            verified: { $ifNull: ["$author.verified", false] },
          },
          owner: {
            _id: "$owner._id",
            displayName: "$owner.displayName",
            email: "$owner.email",
          },
        },
      },
      facetStages(skip, limit)
    );

    const result = await collections().posts.aggregate(pipeline).toArray();
    const { items, total } = readFacetResult(result);

    return res.status(200).json({
      success: true,
      message: "Posts retrieved successfully.",
      posts: items,
      pagination: buildPagination(page, limit, total),
    });
  } catch (error) {
    return next(error);
  }
};

export const updatePostStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};

    if (!isValidId(id)) {
      return sendInvalidId(res, "post");
    }

    if (!POST_STATUSES.includes(status) || status === "pending") {
      return res.status(400).json({
        success: false,
        message: "Post status must be draft or published.",
      });
    }

    const { authors, posts } = collections();
    const post = await posts.findOne({ _id: new ObjectId(id) });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    if (post.status === status) {
      return res.status(409).json({
        success: false,
        message: `This post is already ${status}.`,
      });
    }

    if (status === "published") {
      if (post.status !== "draft" && post.status !== "pending") {
        return res.status(409).json({
          success: false,
          message: `A post with status ${post.status} cannot be published.`,
        });
      }

      const author = await authors.findOne({ _id: post.authorId });

      if (!author) {
        return res.status(409).json({
          success: false,
          message: "This post has no valid author record.",
        });
      }

      if (post.userId && String(author.userId) !== String(post.userId)) {
        return res.status(409).json({
          success: false,
          message:
            "This post and its author record do not belong to the same account.",
        });
      }

      if (author.verified !== true) {
        return res.status(409).json({
          success: false,
          message: "Only a verified author's work can be published.",
        });
      }
    }

    const now = new Date();
    let postSlug = post.slug;

    if (status === "published" && !postSlug) {
      postSlug = await createUniqueSlug(posts, slugify(post.title));
    }

    const update =
      status === "published"
        ? {
            $set: {
              status: "published",
              publishedAt: now,
              publishedBy: req.adminUser._id,
              updatedAt: now,
              ...(postSlug ? { slug: postSlug } : {}),
            },
          }
        : {
            $set: { status: "draft", updatedAt: now },
            $unset: { publishedAt: "", publishedBy: "" },
          };

    const updatedPost = await posts.findOneAndUpdate(
      { _id: post._id, status: post.status },
      update,
      { returnDocument: "after" }
    );

    if (!updatedPost) {
      return res.status(409).json({
        success: false,
        message: "This post was already updated. Reload and try again.",
      });
    }

    return res.status(200).json({
      success: true,
      message:
        status === "published"
          ? "Post published successfully."
          : "Post moved back to draft.",
      post: {
        _id: updatedPost._id,
        title: updatedPost.title,
        category: updatedPost.category,
        status: updatedPost.status,
        slug: updatedPost.slug ?? null,
        publishedAt: updatedPost.publishedAt ?? null,
        updatedAt: updatedPost.updatedAt,
      },
    });
  } catch (error) {
    return next(error);
  }
};




