# Adrie by Epitomic

Use **Light Pen** to identify the product and **Bloom** to identify generative
features. The two symbols have different roles.

| Use | Artwork | Implementation |
| --- | --- | --- |
| Repository header | [Adrie by Epitomic](../../assets/logo/adrie-logo.svg) | [Primary lockup](light-pen/primary-lockup.svg) |
| Browser tab, sign-in, project switcher | [Light Pen tile](../../assets/logo/adrie-mark.svg) | [Dashboard favicon](../../dashboard/public/favicon.svg) |
| Circular profile artwork | [Light Pen avatar](light-pen/avatar.svg) | [Small avatar](light-pen/avatar-small.svg) |
| Assistant replies and generative actions | [Bloom on dark](bloom/bloom-dark.svg) · [Bloom on light](bloom/bloom-light.svg) | [Bloom component](../../dashboard/src/components/Bloom.tsx) |
| Generation in progress | [Animated Bloom](bloom/bloom-dark-active.svg) | [Motion and reduced motion](../../dashboard/src/index.css) |

## Using Bloom

Use the small cut at 16–24 px. On dark surfaces use amber `#E59A3C`, on light
surfaces use `#AC550F`. In a filled button the icon can inherit the label color.
Only animate while a request is in progress. Keep the action or status visible
as text and respect the user's reduced-motion preference.

[Usage guide](bloom/README.md) · [Bloom downloads](adrie-bloom.zip) · [Visual comparison](bloom/preview.png)

## Earlier explorations

Iris, Chime, and Drift are archived studies. The original Light Pen package
also contains Iris. Use the Bloom files above for generative features.
