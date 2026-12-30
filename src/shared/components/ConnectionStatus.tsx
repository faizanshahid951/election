export type LinkState = "up" | "down" | "reconnecting";

const COPY = {
  EN: { down: "Disconnected", reconnecting: "Reconnecting..." },
  UR: { down: "منقطع", reconnecting: "دوبارہ رابطہ ہو رہا ہے..." },
};

export function ConnectionStatus({ state, language }: { state: LinkState; language: "EN" | "UR" }) {
  if (state === "up") return null;
  const text = COPY[language][state];
  return (
    <div className={`connection ${state === "reconnecting" ? "is-reconnecting" : "is-offline"}`} role="status">
      <span className="pulse" />
      <strong>{text}</strong>
    </div>
  );
}
