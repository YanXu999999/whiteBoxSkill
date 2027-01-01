// level-whitebox 测试角色工程模板（由 new_project.py 生成，勿手改）
using UnrealBuildTool;

public class __WB_MODULE__ : ModuleRules
{
	public __WB_MODULE__(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicDependencyModuleNames.AddRange(new string[] {
			"Core",
			"CoreUObject",
			"Engine",
			"InputCore"
		});
	}
}
