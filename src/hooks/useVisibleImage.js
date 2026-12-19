import { useEffect, useRef, useState } from 'react';

export default function useVisibleImage(key, load) {
    const slot = useRef(null);
    const [image, setImage] = useState(null);

    useEffect(() => {
        if (!key || !slot.current) return;
        let active = true;
        const fetchImage = () => load(key).then(url => {
            if (active && url) setImage({ key, url });
        });
        let observer;
        if (typeof IntersectionObserver === 'undefined') fetchImage();
        else {
            observer = new IntersectionObserver(([entry]) => {
                if (!entry.isIntersecting) return;
                observer.disconnect();
                fetchImage();
            }, { rootMargin: '100px' });
            observer.observe(slot.current);
        }
        return () => { active = false; observer?.disconnect(); };
    }, [key, load]);

    return [slot, image?.key === key ? image?.url : null];
}
