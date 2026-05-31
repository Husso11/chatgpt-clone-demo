export function errorHandler(err, req, res, next) {
  console.error('error in request: ', err.message);
  return res
    .status(err.status || 500)
    .json({ status: false, message: err.message || "something went wrong" });
}
