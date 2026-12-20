/** What a link points to. GET /link-previews?url= */
export interface ILinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  site_name: string;
  image_url: string | null;
  image_width: number | null;
  image_height: number | null;
}
