/** Presentation build (`npm run demo`): one seeded spill, no new analysis runs. */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO === "1";

/** Display identity shown when no one is signed in (sidebar and avatar). */
export const USER_NAME = "Victor Ogbonna";
export const USER_INITIALS = "VO";
export const ACTOR_LABEL = { regulator: "Regulator", operator: "Operator", community: "Community" } as const;
