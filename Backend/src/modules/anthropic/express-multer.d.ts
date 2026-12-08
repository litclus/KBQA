/**
 * Multer ships without types and `@types/multer` is not installed, so declare the
 * subset of `Express.Multer.File` used by the Anthropic files upload route.
 */
declare namespace Express {
  namespace Multer {
    interface File {
      fieldname: string
      originalname: string
      encoding: string
      mimetype: string
      size: number
      destination: string
      filename: string
      path: string
      buffer: Buffer
    }
  }
}
