import "./stickers.css";

export default function PackTabs(props: { stickers: boolean; change: (next: boolean) => void; disabled?: boolean }) {
  return (
    <div class="pack-tabs" role="group" aria-label="Pack type" classList={{ stickers: props.stickers }}>
      <button aria-pressed={!props.stickers} disabled={props.disabled} onClick={() => props.change(false)}>Emoji</button>
      <button aria-pressed={props.stickers} disabled={props.disabled} onClick={() => props.change(true)}>Stickers</button>
    </div>
  );
}
