import { scrollBehavior } from '../../lib/utils.js';
import { useEffect, useRef, useState } from 'react';
import TitleTile from './TitleTile.jsx';
import { I } from '../../lib/icons.jsx';

export default function TitleRow({ items }) {
    const track = useRef(null);
    const [arrows, setArrows] = useState({});
    useEffect(() => {
        const el = track.current;
        const check = () => {
            const left = el.scrollLeft > 1;
            const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
            setArrows(last => last.left === left && last.right === right ? last : { left, right });
        };
        const observer = new ResizeObserver(check);
        observer.observe(el);
        el.addEventListener('scroll', check, { passive: true });
        return () => { observer.disconnect(); el.removeEventListener('scroll', check); };
    }, [items]);
    const move = dir => track.current.scrollBy({ left: dir * track.current.clientWidth * 0.85, behavior: scrollBehavior() });
    return (
        <div className="title-row">
            <div className="title-track" ref={track}>
                {items.map(item => <TitleTile key={`${item.media_type}-${item.id}`} item={item} />)}
            </div>
            {arrows.left && <button className="title-prev" aria-label="Прокрутить влево" onClick={() => move(-1)}>{I.back}</button>}
            {arrows.right && <button className="title-next" aria-label="Прокрутить вправо" onClick={() => move(1)}>{I.back}</button>}
        </div>
    );
}
