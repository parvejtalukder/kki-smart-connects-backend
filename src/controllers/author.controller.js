import { ObjectId } from "mongodb";

import { getDB } from "../config/mongodb.js";

const collections = () => {
  const db = getDB();

  return {
    applications: db.collection("applications"),
    posts: db.collection("posts"),
  };
};

const isValidId = (value) => ObjectId.isValid(value);

const summarizeApplication = (application) => ({
  _id: application._id,
  type: application.type,
  status: application.status,
  submittedAt: application.submittedAt ?? application.createdAt ?? null,
  reviewedAt: application.reviewedAt ?? null,
  reviewNote: application.reviewNote ?? null,
  postCount: Array.isArray(application.postIds) ? application.postIds.length : 0,
  createdAt: application.createdAt ?? null,
  updatedAt: application.updatedAt ?? null,
});

const summarizeApplicationLink = (application) => {
  if (!application) {
    return null;
  }

  return {
    _id: application._id,
    type: application.type,
    status: application.status,
    submittedAt: application.submittedAt ?? application.createdAt ?? null,
  };
};

export const getStudio = async (req, res, next) => {
  try {
    const { dbUser, author } = req;
    const { applications: applicationsCollection, posts: postsCollection } = collections();

    const [applications, posts] = await Promise.all([
      applicationsCollection
        .find({ authorId: req.author._id })
        .sort({ submittedAt: -1, _id: -1 })
        .toArray(),
      postsCollection
        .find({ authorId: req.author._id })
        .sort({ createdAt: -1, _id: -1 })
        .toArray(),
    ]);

    const applicationMap = new Map(
      applications.map((application) => [String(application._id), application])
    );

    const applicationSummaries = applications.map(summarizeApplication);

    const postSummaries = posts.map((post) => ({
      _id: post._id,
      title: post.title,
      category: post.category,
      theme: post.theme,
      content: post.content,
      wordCount: post.wordCount ?? null,
      status: post.status,
      createdAt: post.createdAt ?? null,
      updatedAt: post.updatedAt ?? null,
      publishedAt: post.publishedAt ?? null,
      application: summarizeApplicationLink(
        applicationMap.get(String(post.applicationId))
      ),
    }));

    return res.status(200).json({
      success: true,
      message: "Author studio retrieved successfully.",
      author: {
        _id: author._id,
        publicName: author.publicName,
        slug: author.slug,
        bio: dbUser.bio ?? "",
        photoURL: author.photoURL || dbUser.photoURL || null,
        verified: author.verified === true,
        verifiedAt: author.verifiedAt ?? null,
        createdAt: author.createdAt ?? null,
        updatedAt: author.updatedAt ?? null,
      },
      account: {
        displayName: dbUser.displayName ?? "",
        email: dbUser.email ?? "",
        language: dbUser.language ?? "",
      },
      applications: applicationSummaries,
      posts: postSummaries,
      counts: {
        applications: applicationSummaries.length,
        posts: postSummaries.length,
        drafts: postSummaries.filter((post) => post.status === "draft").length,
        published: postSummaries.filter((post) => post.status === "published").length,
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const getApplication = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid application ID.",
      });
    }

    const { applications, posts } = collections();
    const application = await applications.findOne({
      _id: new ObjectId(id),
      authorId: req.author._id,
    });

    if (!application) {
      return res.status(404).json({
        success: false,
        message: "Application not found.",
      });
    }

    const applicationPosts = await posts
      .find({ applicationId: application._id, authorId: req.author._id })
      .sort({ order: 1, _id: 1 })
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Application retrieved successfully.",
      application: summarizeApplication(application),
      posts: applicationPosts.map((post) => ({
        _id: post._id,
        order: post.order ?? null,
        title: post.title,
        category: post.category,
        theme: post.theme,
        content: post.content,
        wordCount: post.wordCount ?? null,
        status: post.status,
        createdAt: post.createdAt ?? null,
        updatedAt: post.updatedAt ?? null,
        publishedAt: post.publishedAt ?? null,
      })),
    });
  } catch (error) {
    return next(error);
  }
};

export const getPost = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    const { applications, posts } = collections();
    const post = await posts.findOne({
      _id: new ObjectId(id),
      authorId: req.author._id,
    });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found.",
      });
    }

    const application =
      post.applicationId && isValidId(post.applicationId)
        ? await applications.findOne({
            _id: new ObjectId(post.applicationId),
            authorId: req.author._id,
          })
        : null;

    return res.status(200).json({
      success: true,
      message: "Post retrieved successfully.",
      post: {
        _id: post._id,
        order: post.order ?? null,
        title: post.title,
        category: post.category,
        theme: post.theme,
        content: post.content,
        wordCount: post.wordCount ?? null,
        status: post.status,
        featuredMediaId: post.featuredMediaId ?? null,
        createdAt: post.createdAt ?? null,
        updatedAt: post.updatedAt ?? null,
        publishedAt: post.publishedAt ?? null,
      },
      application: summarizeApplicationLink(application),
    });
  } catch (error) {
    return next(error);
  }
};

export const getApplicationStatus = async (req, res, next) => {
  try {
    const firebaseUid = req.user?.uid;

    if (!firebaseUid) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const db = getDB();
    const user = await db.collection("users").findOne({ firebaseUid });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Account not found.",
      });
    }

    const author = await db
      .collection("authors")
      .findOne({ userId: user._id }, { projection: { verified: 1 } });

    const verifiedAuthor = author?.verified === true;

    const application = await db
      .collection("applications")
      .findOne({ userId: user._id }, { sort: { submittedAt: -1, _id: -1 } });

    if (!application) {
      return res.status(200).json({
        success: true,
        message: "No application found.",
        verifiedAuthor,
        hasApplication: false,
        canReapply: false,
        application: null,
      });
    }

    let postTitle = null;

    if (Array.isArray(application.postIds) && application.postIds.length) {
      const post = await db
        .collection("posts")
        .findOne(
          { _id: application.postIds[0], userId: user._id },
          { projection: { title: 1 } }
        );

      postTitle = post?.title ?? null;
    }

    return res.status(200).json({
      success: true,
      message: "Application status retrieved successfully.",
      verifiedAuthor,
      hasApplication: true,
      canReapply: application.status === "rejected" && !verifiedAuthor,
      application: {
        _id: application._id,
        status: application.status,
        type: application.type,
        submittedAt: application.submittedAt ?? application.createdAt ?? null,
        updatedAt: application.updatedAt ?? null,
        reviewedAt: application.reviewedAt ?? null,
        reviewNote: application.reviewNote ?? null,
        postTitle,
      },
    });
  } catch (error) {
    return next(error);
  }
};


