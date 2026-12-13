export default {
  trailingSlash: true,
  devIndicators: false,
  webpack(config, { isServer, webpack }) {
    // Match pptxgenjs's browser mapping for its optional Node file writers.
    if (!isServer) config.plugins.push(new webpack.IgnorePlugin({
      resourceRegExp: /^node:(fs|https)$/,
      contextRegExp: /pptxgenjs/,
    }));
    return config;
  },
};
