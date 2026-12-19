import { api } from "./client";
import type { CookState, Step } from "./types";

export interface Attribution { post_id: number; title: string; author: string }

export interface PublicRecipe {
  title: string;
  servings: number;
  ingredient_lines: string[];
  prep: Step[];
  steps: Step[];
  attribution: Attribution | null;
}

export interface CommunityPost {
  id: number;
  title: string;
  author: string;
  revision: number;
  tags: string[];
  photo_url: string | null;
  made_count: number;
  like_count: number;
  comment_count: number;
}

export interface CommunityComment {
  id: number;
  author: string;
  body: string;
  created_at: number;
  edited_at: number | null;
  can_edit: boolean;
}

type ReportReason = "spam" | "abuse" | "unsafe advice" | "other";
export interface Report { id: number; post_id: number; reason: ReportReason; author: string; body: string }
export interface CommunityDetail extends CommunityPost, PublicRecipe {
  is_owner: boolean;
  made: boolean;
  liked: boolean;
  warnings: string[];
  comments: CommunityComment[];
  has_more_comments: boolean;
}

export interface PublishPreview extends PublicRecipe {
  version: number;
  author: string;
  post_id: number | null;
  published: boolean;
  has_photo: boolean;
  tags: string[];
}

const posts = "/community/posts";
const post = (id: number) => `${posts}/${id}`;
const comments = (id: number) => `${post(id)}/comments`;
const publishPath = (id: number) => `/community/recipes/${id}`;

export const listCommunity = (q: string, tag: string, page: number, signal: AbortSignal) =>
  api.get<{ posts: CommunityPost[]; has_more: boolean }>(posts, { q, tag, page }, signal);
export const getCommunity = (id: number, page: number, signal: AbortSignal) =>
  api.get<CommunityDetail>(post(id), { page }, signal);
export const previewPublication = (id: number, signal: AbortSignal) =>
  api.get<PublishPreview>(`${publishPath(id)}/preview`, undefined, signal);
export const publishRecipe = (id: number, form: FormData) =>
  api.upload<{ id: number; revision: number }>(`${publishPath(id)}/publish`, form);
export const unpublishPost = (id: number) => api.del(post(id));
export const cookCommunity = (id: number) => api.post<CookState>(`${post(id)}/cook`);
export const copyCommunity = (id: number) => api.post<{ recipe_id: number; created: boolean }>(`${post(id)}/copy`);
export const reactToPost = (id: number, made: boolean, liked: boolean) => api.put<void>(`${post(id)}/reaction`, { made, liked });
export const addComment = (id: number, body: string) => api.post<CommunityComment>(comments(id), { body });
export const editComment = (id: number, cid: number, body: string) => api.put<void>(`${comments(id)}/${cid}`, { body });
export const deleteComment = (id: number, cid: number) => api.del(`${comments(id)}/${cid}`);
export const reportComment = (id: number, cid: number, reason: ReportReason) =>
  api.post<void>(`${comments(id)}/${cid}/report`, { reason });
export const listReports = (signal: AbortSignal) => api.get<{ reports: Report[] }>("/community/moderation", undefined, signal);
export const resolveReport = (id: number, action: "dismiss" | "hide") => api.post<void>(`/community/moderation/${id}`, { action });
