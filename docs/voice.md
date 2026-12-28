# Microphone clean-up

Settings → Voice & video → Voice clean-up. It applies to calls and voice notes, straight away, also in the middle of a call. It's about the microphone on this computer, so it doesn't follow your account.

The order is: microphone (the browser can remove the echo; off by default) → noise suppression → voice gate and volume levelling (off by default) → your microphone volume → the call.

## Noise suppression

- **Strong** (the default) is DeepFilterNet3, a neural network that keeps the voice and takes out the rest. It runs on the computer; no sound goes to a service. It adds about 60 ms of delay. Its files (about 11 MB to download) come with Hyper, load the first time a microphone opens, and aren't kept for offline use.
- **Standard** is what the browser or WebView has built in.
- **Off** also turns the automatic gate off.

A microphone opens straight away with Standard while Strong loads. If Strong can't load, the computer can't keep up, or (in Firefox) the microphone doesn't run at 48 kHz, Standard stays on and Settings says why.

## Voice gate

`src/features/calls/gate.worklet.js` sends silence unless you're talking. On automatic it follows how loud your voice usually is and opens 17 dB under that, so a quieter voice or a TV behind you stays out. Until it has heard you, it lets nearly everything through. Volume levelling comes after the gate and goes by your voice alone; done before it, a voice behind you would be turned up to yours.

It can't tell whose voice it hears: someone nearly as loud as you gets through. Setting the sensitivity by hand helps then.

## Code

`src/features/calls/voiceFilter.ts` has the settings and the two filters, `openMic` in `audio.ts` puts them together and swaps them while a call goes on.
