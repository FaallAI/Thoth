/**
 * The accounts and proxy tables. A card narrower than 64rem (it follows the card, not the window,
 * so an open sidebar counts) shows each row as a block whose cells carry their column's name.
 */
export const STACKED = {
  table: "@max-5xl:block",
  head: "@max-5xl:sr-only",
  body: "@max-5xl:block",
  row: "@max-5xl:grid @max-5xl:grid-cols-2 @max-5xl:gap-x-4 @max-5xl:gap-y-3 @max-5xl:py-4 @max-5xl:first:pt-0 @max-5xl:last:pb-0 @max-5xl:hover:bg-transparent @max-5xl:has-aria-expanded:bg-transparent @max-5xl:@xl:grid-cols-3",
  cell: "whitespace-normal @max-5xl:min-w-0 @max-5xl:p-0 @max-5xl:data-label:before:mb-1 @max-5xl:data-label:before:block @max-5xl:data-label:before:text-xs @max-5xl:data-label:before:text-muted-ink @max-5xl:data-label:before:content-[attr(data-label)]",
  wide: "@max-5xl:col-span-full",
} as const;
