import { Show } from "solid-js";
import Icon from "@/components/icons/Icon";
import { goBack, phone } from "@/app/phone";

/** On a phone, the button at the left of a page's header, back to the lists. */
export default function PhoneBack() {
  return (
    <Show when={phone()}>
      <button class="icon phone-back" title="Back" aria-label="Back" onClick={goBack}>
        <Icon name="chevronRight" />
      </button>
    </Show>
  );
}
