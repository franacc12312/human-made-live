import { createClient } from "@supabase/supabase-js";
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);
export const COLORS = [
  "#E5484D",
  "#3E63DD",
  "#FFC53D",
  "#30A46C",
  "#F76B9C",
  "#F76808",
  "#8E4EC6",
  "#1C1C1C",
];
export const COLOR_NAMES = [
  "Red",
  "Blue",
  "Yellow",
  "Green",
  "Pink",
  "Orange",
  "Purple",
  "Black",
];
export const WALL_THRESHOLD = 10; // Change this AND public.settings.wall_threshold to 5 for a demo.
export type Turn = {
  id: string;
  viewer_id: string;
  nickname: string;
  status: string;
  joined_at: string;
  ready_started_at: string | null;
  turn_started_at: string | null;
  ended_at: string | null;
  final_likes: number | null;
  threshold: number | null;
};
export type Stroke = { id: string; path: string; color: string; seq?: number };
export type Artwork = {
  id: string;
  nickname: string;
  image_url: string;
  likes: number;
  created_at: string;
};
