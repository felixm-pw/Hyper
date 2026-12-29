// Cloudflare Pages runs this at /_matrix/push/v1/notify, the path Matrix servers require.
import { handle } from "../../../../relay/push.js";

export const onRequest = ({ request, env }) => handle(request, env);
