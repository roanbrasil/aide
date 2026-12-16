export function activate(registry, context) {
  registry.register({
    id: "sample-tool-plugin",
    name: "Sample Community Tool Plugin",
    version: "0.1.0",
    assistantTools: {
      sample_ping: {
        name: "sample_ping",
        description: "Returns project metadata from a community plugin",
        risk: "read",
        parameters: { type: "object", properties: { message: { type: "string" } } },
        async execute(_project, args) {
          return {
            ok: true,
            plugin: "sample-tool-plugin",
            message: args?.message ?? "pong",
            projectRoot: context.projectRoot,
          };
        },
      },
    },
  });
}
