import { useEffect } from 'react';

const controls = 'input, select, textarea, [aria-required]';
const relevantNodes = `${controls}, label, legend`;

/** One presentation rule for native forms, custom pickers and portalled dialogs.
 * Required semantics stay on the control; optional/search fields are untouched.
 */
export function updateRequiredFieldIndicators(root: Document) {
  const requiredLabels = new Set<Element>();
  const addLabel = (label: Element) => {
    const caption = label.firstElementChild;
    requiredLabels.add(label.querySelector(controls) && caption?.tagName === 'SPAN' && !caption.querySelector(controls)
      ? caption : label);
  };
  root.querySelectorAll<HTMLElement>(controls).forEach(control => {
    if (control.matches(':disabled, [aria-disabled="true"], input[type="hidden"]')) return;
    if (!control.hasAttribute('required') && control.getAttribute('aria-required') !== 'true') return;
    const nativeLabels = (control as HTMLInputElement).labels;
    if (nativeLabels?.length) {
      nativeLabels.forEach(addLabel);
      return;
    }
    const labelledBy = control.getAttribute('aria-labelledby');
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach(id => {
        const label = root.getElementById(id);
        if (label) addLabel(label);
      });
      return;
    }
    // Older forms use a sibling caption, sometimes with an input adornment
    // wrapper. Never walk past another field or an entire form/dialog.
    let container = control.parentElement;
    for (let depth = 0; container && depth < 2; depth++, container = container.parentElement) {
      const label = Array.from(container.children).find(child => child.tagName === 'LABEL' && !child.querySelector(controls));
      if (label) { addLabel(label); break; }
      if (container.matches('form, [role="dialog"]')) break;
    }
  });
  root.querySelectorAll('[data-required-field]').forEach(label => {
    if (!requiredLabels.has(label)) label.removeAttribute('data-required-field');
  });
  requiredLabels.forEach(label => label.setAttribute('data-required-field', 'true'));
}

export function RequiredFieldIndicators() {
  useEffect(() => {
    let frame = 0;
    const observer = new MutationObserver(records => {
      const relevant = records.some(record => record.type === 'attributes' ||
        [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element &&
          (node.matches(relevantNodes) || node.querySelector(relevantNodes))));
      if (!relevant || frame) return;
      frame = requestAnimationFrame(() => { frame = 0; updateRequiredFieldIndicators(document); });
    });
    updateRequiredFieldIndicators(document);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['required', 'aria-required', 'disabled', 'aria-disabled', 'id', 'for', 'aria-labelledby'] });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  return null;
}
