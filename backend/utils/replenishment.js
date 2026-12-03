function sizeLabel(size) {
  return typeof size === 'string' ? size : size?.label;
}

function isSizeAvailable(size) {
  return typeof size === 'string' || size?.in_stock !== false;
}

function getNextAvailableSize(sizes, currentSize) {
  if (!Array.isArray(sizes) || typeof currentSize !== 'string') return null;
  const currentIndex = sizes.findIndex(size => sizeLabel(size) === currentSize);
  if (currentIndex < 0) return null;
  return sizes.slice(currentIndex + 1).find(isSizeAvailable) || null;
}

function getQuarterStart(date = new Date()) {
  const month = Math.floor(date.getUTCMonth() / 3) * 3;
  return new Date(Date.UTC(date.getUTCFullYear(), month, 1));
}

function getPreviousQuarterStart(date = new Date()) {
  const current = getQuarterStart(date);
  return new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 3, 1));
}

function collectReplenishmentCandidates(orders, now = new Date()) {
  const latest = new Map();
  for (const order of [...orders].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    for (const item of order.order_items || []) {
      const product = item.products;
      if (!product || !product.id || product.is_visible !== true || product.in_stock === false || product.in_stock === 0) continue;
      const options = item.selected_options && typeof item.selected_options === 'object'
        ? item.selected_options : {};
      const isChildClothing = product.category === 'clothing' &&
        typeof options.person === 'string' && options.person.startsWith('Child') &&
        typeof options.size === 'string';
      const key = isChildClothing
        ? `${product.id}:${options.person}:${options.clothing_choice || ''}`
        : product.id;
      const previous = latest.get(key);
      if (previous) {
        if (previous.order.id && previous.order.id === order.id) {
          previous.quantity += Number(item.quantity) || 0;
        }
        continue;
      }
      latest.set(key, {
        order, item, product, options, isChildClothing,
        quantity: Number(item.quantity) || 0,
      });
    }
  }

  const candidates = [];
  for (const { order, product, options, isChildClothing, quantity } of latest.values()) {
    const purchasedAt = Date.parse(order.created_at);
    if (!Number.isFinite(purchasedAt)) continue;
    let size = null;
    let reason = null;
    if (isChildClothing && getQuarterStart(new Date(purchasedAt)).getTime() < getQuarterStart(now).getTime()) {
      const next = getNextAvailableSize(product.sizes, options.size);
      if (next) {
        size = sizeLabel(next);
        reason = 'A larger size may be worth checking.';
      }
    }
    const interval = product.replenishment_interval_days;
    if (Number.isInteger(interval) && interval >= 1 && interval <= 3650 &&
        now.getTime() - purchasedAt >= interval * 24 * 60 * 60 * 1000) {
      reason = reason ? `${reason} This item is also due for a freshness check.` : 'It may be time to check this item’s date and replenish it if needed.';
    }
    if (!reason) continue;
    const selectedVariants = (Array.isArray(product.variant_groups) ? product.variant_groups : []).map(group => {
      const selected = Array.isArray(options.variants)
        ? options.variants.find(variant => variant?.group === group.name)
        : null;
      const optionIndex = Array.isArray(group.options)
        ? group.options.findIndex(option => option?.label === selected?.option)
        : -1;
      return optionIndex >= 0 ? optionIndex : 0;
    });
    candidates.push({
      product_id: product.id,
      name: product.name,
      quantity: Math.max(1, Math.min(quantity, 99)),
      selected_size: size || (typeof options.size === 'string' ? options.size : null),
      selected_color: typeof options.color === 'string' ? options.color : null,
      selected_variants: selectedVariants,
      reason,
    });
  }
  return candidates;
}

module.exports = {
  sizeLabel,
  getNextAvailableSize,
  getQuarterStart,
  getPreviousQuarterStart,
  collectReplenishmentCandidates,
};
