/**
 * Focuses the first enabled `SearchInput` inside the currently active tab.
 */
export function focusActiveSearchInput(root: ParentNode = document): boolean {
  const activeTab = root.querySelector(".tab-content.active-tab");
  const scope: ParentNode = activeTab ?? root;
  const inputs = Array.from(
    scope.querySelectorAll<HTMLInputElement>('input[data-search-input="true"]')
  );
  const target = inputs.find(
    (input) =>
      !input.disabled &&
      !input.readOnly &&
      !input.closest('[hidden], [aria-hidden="true"], .inactive-tab')
  );
  if (!target) return false;
  target.focus({ preventScroll: true });
  target.select();
  return true;
}
