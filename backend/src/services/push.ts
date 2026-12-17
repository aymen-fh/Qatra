import { PushToken } from "../models/index.js";

/** Push notifications (FCM; Firebase is used ONLY for push). Mock until credentials exist: it counts devices and logs, the real HTTP v1 sender plugs in behind this function. */
export async function sendPush(log: { info: (m: string) => void }, userId: string, title: string): Promise<number> {
  const n = await PushToken.countDocuments({ user_id: userId });
  if (n) log.info(`[push mock] user=${userId} devices=${n} title=${title}`);
  return 0;
}
