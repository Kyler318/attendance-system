// 數字格唔准用滑鼠滾輪或者上下鍵改數值,避免老師碌頁時唔覺意改咗分數
export function installNoNumberScroll() {
  // 滾輪:如果游標喺一個已聚焦嘅數字格上面,先 blur,咁滾輪就只會碌頁,唔會改數
  document.addEventListener(
    'wheel',
    (e) => {
      const el = e.target;
      if (el instanceof HTMLInputElement && el.type === 'number' && document.activeElement === el) el.blur();
    },
    { passive: true, capture: true }
  );
  // 上下鍵:數字格入面唔准加減
  document.addEventListener(
    'keydown',
    (e) => {
      const el = e.target;
      if (el instanceof HTMLInputElement && el.type === 'number' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) e.preventDefault();
    },
    true
  );
}
