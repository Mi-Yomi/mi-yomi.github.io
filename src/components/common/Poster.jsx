import { useEffect, useRef } from 'react';

// Native lazy loading can request several screens of posters at once. Keep a
// small lead on both page scroll and horizontal rows with one shared observer.
const nearby = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        nearby.unobserve(target);
        target.src = target.dataset.poster;
    }
}, { rootMargin: '300px 220px', scrollMargin: '240px 180px' });

export default function Poster({ src, ...props }) {
    const ref = useRef(null);
    useEffect(() => {
        if (!nearby) return;
        const image = ref.current;
        nearby.observe(image);
        return () => nearby.unobserve(image);
    }, [src]);

    return <img key={src} ref={ref} alt="" decoding="async" loading="lazy"
        data-poster={nearby ? src : undefined} src={nearby ? undefined : src} {...props} />;
}
