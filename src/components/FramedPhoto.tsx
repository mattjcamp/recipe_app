// A photo shown inside a fixed frame without ever being blown up past its own
// pixels.
//
// Recipe photos used to be stretched to fill the box (`w-full object-cover`):
// a small or low-resolution picture got scaled up and a portrait shot was
// cropped to a thin, zoomed-in strip, which is what made some of them look
// blurry. Here the frame keeps its size, the photo is drawn at most at its
// natural size and is never cropped, and the space around it is filled with a
// heavily blurred copy of the same picture (where blur is the point, so low
// resolution doesn't show).
//
// No hooks, so it renders in both server and client components. The two <img>
// elements stay mounted when `src` changes, so swapping the URL keeps the old
// picture on screen until the new one has loaded.
export default function FramedPhoto({
  src,
  alt,
  className = "",
}: {
  src: string;
  alt: string;
  /** Frame size/shape, e.g. "aspect-[4/3] max-h-80". */
  className?: string;
}) {
  return (
    <div
      className={`relative w-full overflow-hidden rounded-lg bg-slate-100 ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
      />
      <div className="absolute inset-0 flex items-center justify-center">
        {/* No width/height set: the image keeps its natural size and only
            shrinks (max-w/max-h) to fit, so it is never upscaled. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          className="relative h-auto max-h-full w-auto max-w-full object-contain"
        />
      </div>
    </div>
  );
}
