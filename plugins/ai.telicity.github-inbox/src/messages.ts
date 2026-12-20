// Protocol 1 provides the locale on initialization, before any command runs.
let korean = false;
globalThis.addEventListener?.("message", ({ data }) => {
  if (data?.method === "initialize") korean = /^ko(-|$)/i.test(data.params?.locale ?? "");
});
export const text = (en: string, ko: string) => (korean ? ko : en);

export type Problem =
  | "connect"
  | "expired"
  | "limited"
  | "offline"
  | "refused"
  | "failed"
  | "large";
export function explanation(kind: Problem) {
  return {
    connect: text("Connect GitHub to view notifications", "알림을 보려면 GitHub를 연결하세요"),
    expired: text(
      "Your GitHub connection expired. Connect again.",
      "GitHub 연결이 만료됐습니다. 다시 연결하세요.",
    ),
    limited: text(
      "GitHub rate limit reached. Try again later.",
      "GitHub 요청 한도에 도달했습니다. 잠시 후 다시 시도하세요.",
    ),
    offline: text(
      "Cannot reach GitHub. Check your connection.",
      "GitHub에 연결할 수 없습니다. 네트워크를 확인하세요.",
    ),
    refused: text(
      "GitHub denied access. Check account permissions.",
      "GitHub 접근이 거부됐습니다. 계정 권한을 확인하세요.",
    ),
    failed: text("Could not complete the GitHub request.", "GitHub 요청을 완료하지 못했습니다."),
    large: text(
      "Too many items. Try showing only participating threads.",
      "항목이 너무 많습니다. 참여 중인 대화만 표시해 보세요.",
    ),
  }[kind];
}

export function reason(key: string) {
  const labels: Record<string, string> = {
    author: text("Author", "작성자"),
    comment: text("Comment", "댓글"),
    mention: text("Mention", "멘션"),
    subscribed: text("Subscribed", "구독"),
    review_requested: text("Review requested", "리뷰 요청"),
    assign: text("Assigned", "담당자 지정"),
    team_mention: text("Team mention", "팀 멘션"),
    state_change: text("State changed", "상태 변경"),
    ci_activity: text("CI activity", "CI 활동"),
    manual: text("Following", "팔로우"),
    invitation: text("Invitation", "초대"),
    security_alert: text("Security alert", "보안 알림"),
  };
  return Object.hasOwn(labels, key) ? labels[key] : key.replaceAll("_", " ");
}
